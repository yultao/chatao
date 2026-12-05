# chatao

Terminal chat client for an OpenAI-compatible agent API.

Requires **Rust 1.88+** (see `rust-toolchain.toml`).

```bash
cargo run
```

By default chatao talks to `http://localhost:9090/v1` (models + streaming chat completions).

## Configuration

Settings load from `~/.chatao/config.toml` (created on first run; same directory as conversation storage). Environment variables override the file. See `config.toml.example`.

| Setting | Env | TOML key | Default |
| --- | --- | --- | --- |
| API base URL | `CHATAO_API_BASE` | `api_base` | `http://localhost:9090/v1` |
| Bearer token | `CHATAO_API_TOKEN` or `CHATAO_API_KEY` | `api_token` / `api_key` | unset |
| Default model | `CHATAO_MODEL` | `model` / `default_model` | `general` |

Example `~/.chatao/config.toml`:

```toml
api_base = "http://localhost:9090/v1"
# api_token = "sk-..."
model = "general"
```

An empty `api_base` (file or env) is rejected at startup. The runtime model picker (Ctrl+G / Ctrl+M) still works; the last selected model (and per-conversation model) is restored from `~/.chatao/conversations.json`.

### Proxies

HTTP requests use `reqwest`, which already honors the usual proxy environment variables (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`). No extra chatao setting is required.

## Keys

| Key | Action |
| --- | --- |
| Enter | Send (blocked while streaming) |
| Shift/Alt+Enter or Ctrl+J | Newline in prompt |
| Esc | Close model picker → cancel stream → dismiss error → focus Conversations |
| Ctrl+C | Cancel stream if active; otherwise quit |
| Ctrl+R | Retry last turn, or refresh models when offline |
| Ctrl+D | Delete conversation (confirm if non-empty) |
| Ctrl+L | Clear messages in the active conversation |
| Ctrl+G / Ctrl+M | Model picker |
| Ctrl+N | New conversation |
| Tab / Shift+Tab | Cycle focus |
| ? | Toggle key help overlay |
