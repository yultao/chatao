# chatao

Terminal chat client for an OpenAI-compatible agent API.

Requires **Rust 1.88+** (see `rust-toolchain.toml`).

```bash
cargo run
```

By default chatao talks to `http://localhost:9090/v1` (models + streaming chat completions).

## Configuration

Settings load from `~/.chatao/config.toml` (same directory as conversation storage), then environment variables override the file.

| Setting | Env | TOML key | Default |
| --- | --- | --- | --- |
| API base URL | `CHATAO_API_BASE` | `api_base` | `http://localhost:9090/v1` |
| Bearer token | `CHATAO_API_TOKEN` or `CHATAO_API_KEY` | `api_token` / `api_key` | unset |
| Default model | `CHATAO_MODEL` | `model` / `default_model` | `general` |

Example `config.toml`:

```toml
api_base = "http://localhost:9090/v1"
# api_token = "sk-..."
model = "general"
```

The runtime model picker (Ctrl+G / Ctrl+M) still works; the configured default is selected when the model list loads.

### Proxies

HTTP requests use `reqwest`, which already honors the usual proxy environment variables (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`). No extra chatao setting is required.
