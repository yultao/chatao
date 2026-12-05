use std::fs;
use std::io::{Error, ErrorKind};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

const FILE_NAME: &str = "conversations.json";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Snapshot {
    #[serde(default)]
    pub next_id: u32,
    #[serde(default)]
    pub active: usize,
    #[serde(default)]
    pub selected_model: Option<String>,
    #[serde(default)]
    pub conversations: Vec<Conversation>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Conversation {
    pub id: u32,
    #[serde(default = "new_chat_title")]
    pub title: String,
    #[serde(default)]
    pub input: String,
    #[serde(default)]
    pub cursor: usize,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub messages: Vec<Message>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Message {
    pub role: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub speaker: String,
    #[serde(default)]
    pub sent_at: String,
}

pub fn chatao_dir() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")?;
    if home.is_empty() {
        return None;
    }
    Some(PathBuf::from(home).join(".chatao"))
}

pub fn ensure_dir() -> Result<PathBuf, Error> {
    let Some(dir) = chatao_dir() else {
        return Err(Error::new(
            ErrorKind::NotFound,
            "HOME is unset; cannot create ~/.chatao",
        ));
    };
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

pub fn default_path() -> Option<PathBuf> {
    Some(chatao_dir()?.join(FILE_NAME))
}

/// `None` when the file is missing or unreadable. A file that does not parse
/// is moved aside to `conversations.json.bak`.
pub fn load(path: &Path) -> Option<Snapshot> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(_) => return None,
    };
    match serde_json::from_str(&text) {
        Ok(snapshot) => Some(normalize(snapshot)),
        Err(_) => {
            let bak = path.with_extension("json.bak");
            let _ = fs::remove_file(&bak);
            let _ = fs::rename(path, bak);
            None
        }
    }
}

pub fn save(path: &Path, snapshot: &Snapshot) -> Result<(), Error> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    let json = serde_json::to_string_pretty(snapshot)
        .map_err(|error| Error::new(ErrorKind::InvalidData, error))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

fn normalize(mut snapshot: Snapshot) -> Snapshot {
    if snapshot.conversations.is_empty() {
        return Snapshot {
            next_id: 2,
            active: 0,
            selected_model: snapshot.selected_model,
            conversations: vec![Conversation {
                id: 1,
                title: new_chat_title(),
                input: String::new(),
                cursor: 0,
                model: None,
                messages: Vec::new(),
            }],
        };
    }
    let max_id = snapshot
        .conversations
        .iter()
        .map(|conversation| conversation.id)
        .max()
        .unwrap_or(0);
    if snapshot.next_id <= max_id {
        snapshot.next_id = max_id.saturating_add(1);
    }
    if snapshot.active >= snapshot.conversations.len() {
        snapshot.active = snapshot.conversations.len() - 1;
    }
    for conversation in &mut snapshot.conversations {
        let len = conversation.input.chars().count();
        if conversation.cursor > len {
            conversation.cursor = len;
        }
        if let Some(model) = conversation.model.as_mut() {
            let trimmed = model.trim();
            if trimmed.is_empty() {
                conversation.model = None;
            } else if trimmed != model.as_str() {
                *model = trimmed.to_string();
            }
        }
    }
    if let Some(model) = snapshot.selected_model.as_mut() {
        let trimmed = model.trim();
        if trimmed.is_empty() {
            snapshot.selected_model = None;
        } else if trimmed != model.as_str() {
            *model = trimmed.to_string();
        }
    }
    snapshot
}

fn new_chat_title() -> String {
    "New chat".to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("chatao-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn round_trips_a_snapshot() {
        let path = dir("roundtrip").join(FILE_NAME);
        let snapshot = Snapshot {
            next_id: 4,
            active: 0,
            selected_model: Some("knowledge".to_string()),
            conversations: vec![Conversation {
                id: 3,
                title: "Hello".to_string(),
                input: "draft".to_string(),
                cursor: 5,
                model: Some("knowledge".to_string()),
                messages: vec![Message {
                    role: "user".to_string(),
                    content: "Hello".to_string(),
                    speaker: "You".to_string(),
                    sent_at: "2026-12-04 18:00".to_string(),
                }],
            }],
        };
        save(&path, &snapshot).unwrap();
        assert_eq!(load(&path).as_ref(), Some(&snapshot));
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn a_broken_file_is_set_aside() {
        let path = dir("broken").join(FILE_NAME);
        fs::write(&path, "{not json").unwrap();
        assert!(load(&path).is_none());
        assert!(path.with_extension("json.bak").is_file());
        assert!(!path.exists());
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn loads_legacy_snapshots_without_model_fields() {
        let path = dir("legacy").join(FILE_NAME);
        fs::write(
            &path,
            r#"{
              "next_id": 2,
              "active": 0,
              "conversations": [{
                "id": 1,
                "title": "Old",
                "input": "",
                "cursor": 0,
                "messages": []
              }]
            }"#,
        )
        .unwrap();
        let snapshot = load(&path).unwrap();
        assert_eq!(snapshot.selected_model, None);
        assert_eq!(snapshot.conversations[0].model, None);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }
}
