use std::io::{BufReader, Read};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::time::Duration;

use serde::Deserialize;

use crate::config::Config;

#[derive(Clone)]
pub struct Turn {
    pub role: String,
    pub content: String,
}

pub enum StreamMsg {
    Delta(String),
    Done,
    Error(String),
    Cancelled,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteModel {
    pub id: String,
    pub name: String,
}

pub fn list_models(config: &Config) -> Result<Vec<RemoteModel>, String> {
    let client = build_client(3, 10)?;
    let url = format!("{}/models", config.api_base);
    let mut request = client.get(&url);
    request = with_auth(request, config);
    let response = request
        .send()
        .map_err(|error| format!("Could not reach {url}: {error}"))?;
    let status = response.status();
    let text = response
        .text()
        .map_err(|error| format!("Could not read {url}: {error}"))?;
    if !status.is_success() {
        return Err(format!("HTTP {status}: {text}"));
    }
    parse_models(&text)
}

pub fn parse_models(body: &str) -> Result<Vec<RemoteModel>, String> {
    let parsed: ModelsBody =
        serde_json::from_str(body).map_err(|error| format!("Could not read models: {error}"))?;
    let models = parsed
        .data
        .into_iter()
        .filter_map(|model| {
            let id = model.id.trim().to_string();
            if id.is_empty() {
                None
            } else {
                let name = model
                    .name
                    .filter(|name| !name.trim().is_empty())
                    .unwrap_or_else(|| id.clone());
                Some(RemoteModel { id, name })
            }
        })
        .collect();
    Ok(models)
}

#[derive(Deserialize)]
struct ModelsBody {
    #[serde(default)]
    data: Vec<ModelEntry>,
}

#[derive(Deserialize)]
struct ModelEntry {
    #[serde(default)]
    id: String,
    name: Option<String>,
}

pub fn spawn(
    config: Config,
    model: String,
    messages: Vec<Turn>,
    cancel: Arc<AtomicBool>,
    tx: Sender<StreamMsg>,
) {
    std::thread::spawn(move || {
        match read_stream(&config, &model, &messages, &cancel, &tx) {
            Ok(()) => {}
            Err(_) if cancel.load(Ordering::Relaxed) => {
                let _ = tx.send(StreamMsg::Cancelled);
            }
            Err(error) => {
                let _ = tx.send(StreamMsg::Error(error));
            }
        }
    });
}

fn read_stream(
    config: &Config,
    model: &str,
    messages: &[Turn],
    cancel: &AtomicBool,
    tx: &Sender<StreamMsg>,
) -> Result<(), String> {
    if cancel.load(Ordering::Relaxed) {
        let _ = tx.send(StreamMsg::Cancelled);
        return Ok(());
    }

    let client = build_client(10, 600)?;
    let body = serde_json::json!({
        "model": model,
        "messages": messages
            .iter()
            .map(|turn| serde_json::json!({
                "role": turn.role,
                "content": turn.content,
            }))
            .collect::<Vec<_>>(),
        "stream": true,
    });
    let url = format!("{}/chat/completions", config.api_base);
    let response = match send_chat(&client, config, &url, &body) {
        Ok(response) => response,
        Err(error) if is_connect_failure(&error) => {
            // One reconnect attempt on connect/timeout failures only.
            if cancel.load(Ordering::Relaxed) {
                let _ = tx.send(StreamMsg::Cancelled);
                return Ok(());
            }
            send_chat(&client, config, &url, &body).map_err(|retry| {
                format!("{error} (retry failed: {retry})")
            })?
        }
        Err(error) => return Err(error),
    };
    if cancel.load(Ordering::Relaxed) {
        let _ = tx.send(StreamMsg::Cancelled);
        return Ok(());
    }

    let status = response.status();
    if !status.is_success() {
        let text = response.text().unwrap_or_default();
        return Err(format!("HTTP {status}: {text}"));
    }

    let mut reader = BufReader::new(response);
    let mut parser = SseParser::default();
    let mut buf = [0u8; 2048];
    loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = tx.send(StreamMsg::Cancelled);
            return Ok(());
        }
        let read = reader.read(&mut buf).map_err(|error| error.to_string())?;
        if read == 0 {
            break;
        }
        let text = String::from_utf8_lossy(&buf[..read]);
        for item in parser.push(&text) {
            if cancel.load(Ordering::Relaxed) {
                let _ = tx.send(StreamMsg::Cancelled);
                return Ok(());
            }
            let message = match item {
                SseItem::Delta(text) => StreamMsg::Delta(text),
                SseItem::Done => StreamMsg::Done,
            };
            let finished = matches!(message, StreamMsg::Done);
            if tx.send(message).is_err() {
                return Ok(());
            }
            if finished {
                return Ok(());
            }
        }
    }
    if cancel.load(Ordering::Relaxed) {
        let _ = tx.send(StreamMsg::Cancelled);
    } else {
        let _ = tx.send(StreamMsg::Done);
    }
    Ok(())
}

fn send_chat(
    client: &reqwest::blocking::Client,
    config: &Config,
    url: &str,
    body: &serde_json::Value,
) -> Result<reqwest::blocking::Response, String> {
    let mut request = client.post(url).json(body);
    request = with_auth(request, config);
    request
        .send()
        .map_err(|error| format!("Could not reach {url}: {error}"))
}

fn is_connect_failure(error: &str) -> bool {
    let lower = error.to_ascii_lowercase();
    lower.contains("timed out")
        || lower.contains("timeout")
        || lower.contains("connection refused")
        || lower.contains("connect")
        || lower.contains("dns")
        || lower.contains("unreachable")
}

fn build_client(connect_secs: u64, timeout_secs: u64) -> Result<reqwest::blocking::Client, String> {
    // reqwest honors HTTP_PROXY / HTTPS_PROXY / ALL_PROXY / NO_PROXY by default.
    reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(connect_secs))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|error| error.to_string())
}

fn with_auth(
    request: reqwest::blocking::RequestBuilder,
    config: &Config,
) -> reqwest::blocking::RequestBuilder {
    match &config.api_token {
        Some(token) => request.header("Authorization", format!("Bearer {token}")),
        None => request,
    }
}

#[derive(Default)]
pub struct SseParser {
    buffer: String,
}

#[derive(Debug)]
pub enum SseItem {
    Delta(String),
    Done,
}

impl SseParser {
    pub fn push(&mut self, chunk: &str) -> Vec<SseItem> {
        self.buffer.push_str(chunk);
        let mut items = Vec::new();
        while let Some(frame) = take_frame(&mut self.buffer) {
            if frame == "[DONE]" {
                items.push(SseItem::Done);
                continue;
            }
            let Ok(chunk) = serde_json::from_str::<StreamChunk>(&frame) else {
                continue;
            };
            for choice in chunk.choices {
                if let Some(text) = choice
                    .delta
                    .content
                    .as_deref()
                    .filter(|text| !text.is_empty())
                {
                    items.push(SseItem::Delta(text.to_string()));
                }
            }
            // Unknown fields such as agent_messages are ignored so tool
            // payloads and repeated history stay off the transcript.
        }
        items
    }
}

#[derive(Deserialize)]
struct StreamChunk {
    #[serde(default)]
    choices: Vec<StreamChoice>,
}

#[derive(Deserialize)]
struct StreamChoice {
    #[serde(default)]
    delta: StreamDelta,
}

#[derive(Deserialize, Default)]
struct StreamDelta {
    content: Option<String>,
}

fn take_frame(buffer: &mut String) -> Option<String> {
    let split = buffer.find("\n\n").or_else(|| buffer.find("\r\n\r\n"))?;
    let raw = buffer[..split].to_string();
    let rest = if buffer[split..].starts_with("\r\n\r\n") {
        split + 4
    } else {
        split + 2
    };
    *buffer = buffer[rest..].to_string();

    let mut data = String::new();
    for line in raw.lines() {
        let line = line.trim_end_matches('\r');
        if let Some(payload) = line.strip_prefix("data:") {
            if !data.is_empty() {
                data.push('\n');
            }
            data.push_str(payload.trim_start());
        }
    }
    if data.is_empty() {
        None
    } else {
        Some(data)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_sse_deltas_and_ignores_agent_messages() {
        let raw = concat!(
            "data: {\"choices\":[{\"delta\":{\"content\":\"Look \"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"here.\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{}}],\"agent_messages\":[{\"role\":\"tool\",\"content\":\"ignored\"}]}\n\n",
            "data: [DONE]\n\n",
        );
        let mut parser = SseParser::default();
        let items = parser.push(raw);
        assert!(matches!(&items[0], SseItem::Delta(text) if text == "Look "));
        assert!(matches!(&items[1], SseItem::Delta(text) if text == "here."));
        assert!(matches!(items[2], SseItem::Done));
        assert_eq!(items.len(), 3);
    }

    #[test]
    fn parses_the_models_list() {
        let body = r#"{"object":"list","data":[{"id":"general","name":"General","object":"model"},{"id":"knowledge","object":"model"},{"id":"  ","name":"skip"}]}"#;
        let models = parse_models(body).unwrap();
        assert_eq!(
            models,
            vec![
                RemoteModel {
                    id: "general".to_string(),
                    name: "General".to_string(),
                },
                RemoteModel {
                    id: "knowledge".to_string(),
                    name: "knowledge".to_string(),
                },
            ]
        );
    }

    #[test]
    fn cancel_flag_stops_before_request() {
        let (tx, rx) = std::sync::mpsc::channel();
        let cancel = Arc::new(AtomicBool::new(true));
        spawn(
            Config::default(),
            "general".to_string(),
            Vec::new(),
            cancel,
            tx,
        );
        let message = rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert!(matches!(message, StreamMsg::Cancelled));
    }

    #[test]
    fn detects_connect_failures() {
        assert!(is_connect_failure("Could not reach http://x: timed out"));
        assert!(is_connect_failure("connection refused"));
        assert!(!is_connect_failure("HTTP 500: boom"));
    }
}
