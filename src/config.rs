use std::env;
use std::fs;
use std::io::{Error, ErrorKind};
use std::path::PathBuf;

use crate::store;

const DEFAULT_API_BASE: &str = "http://localhost:9090/v1";
const DEFAULT_MODEL: &str = "general";

/// Runtime settings loaded from an optional TOML file, then environment variables.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub api_base: String,
    pub api_token: Option<String>,
    pub default_model: String,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            api_base: DEFAULT_API_BASE.to_string(),
            api_token: None,
            default_model: DEFAULT_MODEL.to_string(),
        }
    }
}

impl Config {
    /// Load config with precedence env > file > defaults.
    /// Creates `~/.chatao` when HOME is set. Returns an error for an empty
    /// `api_base` after overrides are applied.
    pub fn load() -> Result<Self, Error> {
        if let Err(error) = store::ensure_dir() {
            // Missing HOME is fine for ephemeral/test runs; other IO errors are loud.
            if error.kind() != ErrorKind::NotFound {
                return Err(error);
            }
        }

        let mut config = Self::default();
        match config_file_path() {
            Some(path) => {
                match fs::read_to_string(&path) {
                    Ok(text) => apply_toml(&mut config, &text),
                    Err(error) if error.kind() == ErrorKind::NotFound => {}
                    Err(error) => {
                        return Err(Error::new(
                            error.kind(),
                            format!("Could not read {}: {error}", path.display()),
                        ));
                    }
                }
            }
            None => {}
        }
        apply_env(&mut config);
        config.api_base = normalize_base(&config.api_base);
        if config.api_base.is_empty() {
            return Err(Error::new(
                ErrorKind::InvalidInput,
                "api_base is empty; set CHATAO_API_BASE or api_base in ~/.chatao/config.toml",
            ));
        }
        if config.default_model.trim().is_empty() {
            config.default_model = DEFAULT_MODEL.to_string();
        }
        Ok(config)
    }
}

pub fn config_file_path() -> Option<PathBuf> {
    store::chatao_dir().map(|dir| dir.join("config.toml"))
}

fn apply_env(config: &mut Config) {
    if let Ok(base) = env::var("CHATAO_API_BASE") {
        let base = base.trim();
        if !base.is_empty() {
            config.api_base = base.to_string();
        }
    }
    if let Some(token) = env::var("CHATAO_API_TOKEN")
        .ok()
        .or_else(|| env::var("CHATAO_API_KEY").ok())
    {
        let token = token.trim();
        if token.is_empty() {
            config.api_token = None;
        } else {
            config.api_token = Some(token.to_string());
        }
    }
    if let Ok(model) = env::var("CHATAO_MODEL") {
        let model = model.trim();
        if !model.is_empty() {
            config.default_model = model.to_string();
        }
    }
}

fn apply_toml(config: &mut Config, text: &str) {
    for raw in text.lines() {
        let line = strip_toml_comment(raw).trim();
        if line.is_empty() || line.starts_with('[') {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let key = key.trim();
        let Some(value) = parse_toml_string(value.trim()) else {
            continue;
        };
        match key {
            "api_base" => config.api_base = value,
            "api_token" | "api_key" => {
                if value.is_empty() {
                    config.api_token = None;
                } else {
                    config.api_token = Some(value);
                }
            }
            "model" | "default_model" => config.default_model = value,
            _ => {}
        }
    }
}

fn strip_toml_comment(line: &str) -> &str {
    let mut in_string = false;
    let mut chars = line.char_indices();
    while let Some((index, ch)) = chars.next() {
        match ch {
            '"' if in_string => in_string = false,
            '"' => in_string = true,
            '#' if !in_string => return &line[..index],
            '\\' if in_string => {
                let _ = chars.next();
            }
            _ => {}
        }
    }
    line
}

fn parse_toml_string(value: &str) -> Option<String> {
    let value = value.trim();
    if let Some(inner) = value.strip_prefix('"').and_then(|rest| rest.strip_suffix('"')) {
        return Some(unescape_basic(inner));
    }
    if value.is_empty() || value.contains(char::is_whitespace) {
        return None;
    }
    Some(value.to_string())
}

fn unescape_basic(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(ch) = chars.next() {
        if ch == '\\' {
            match chars.next() {
                Some('n') => out.push('\n'),
                Some('t') => out.push('\t'),
                Some('r') => out.push('\r'),
                Some('\\') => out.push('\\'),
                Some('"') => out.push('"'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            }
        } else {
            out.push(ch);
        }
    }
    out
}

fn normalize_base(base: &str) -> String {
    base.trim().trim_end_matches('/').to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_simple_toml_keys() {
        let mut config = Config::default();
        apply_toml(
            &mut config,
            r#"
            # comment
            api_base = "https://example.com/v1/"
            api_token = "secret"
            model = "knowledge"
            "#,
        );
        assert_eq!(config.api_base, "https://example.com/v1/");
        assert_eq!(config.api_token.as_deref(), Some("secret"));
        assert_eq!(config.default_model, "knowledge");
    }

    #[test]
    fn normalize_strips_trailing_slash() {
        assert_eq!(normalize_base("http://localhost:9090/v1/"), "http://localhost:9090/v1");
    }

    #[test]
    fn empty_api_base_from_toml_is_rejected_after_normalize() {
        let mut config = Config::default();
        apply_toml(&mut config, r#"api_base = "   ""#);
        config.api_base = normalize_base(&config.api_base);
        assert!(config.api_base.is_empty());
    }
}
