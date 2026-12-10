# OpenAI stream bot example (`@chatao/sdk`)

Third-party bot that streams an OpenAI-compatible Chat Completions response into Chatao:

1. `@mention` → auto-act
2. `event.publish` `thinking`, then incremental `status` frames with `data.stream` / `data.text` (Runtime Event stream — not chat history)
3. One durable `message.send` with the full reply

Uses `@chatao/sdk` only — no server changes required.

Defaults target **local Ollama** (`http://127.0.0.1:11434/v1`, model `qwen3`). Set `OPENAI_MOCK=1` for an offline mock stream.

## Env

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | `chtb_…` |
| `CHATAO_ROOM_ID` | no | Optional; durable invite memberships are auto-joined via `GET /api/bots/me/rooms` |
| `CHATAO_WS_URL` | no | Default `ws://127.0.0.1:8787/ws` |
| `CHATAO_URL` | no | HTTP origin (derived from WS URL if unset) |
| `CHATAO_BOT_NAME` | no | Default `OpenAiStream` |
| `OPENAI_API_KEY` | no | Env overrides. With default Ollama base, absent key → placeholder `ollama` (live). Non-Ollama bases need a real key or mock. |
| `OPENAI_BASE_URL` | no | Default `http://127.0.0.1:11434/v1` (Ollama OpenAI-compatible) |
| `OPENAI_MODEL` | no | Default `qwen3` |
| `OPENAI_MOCK=1` | no | Force offline mock (does not call the model) |

## Run (local)

```bash
# terminal 1
npm run dev:server

# terminal 2 — provision a bot (UI or POST /api/bots), invite it into a room, then:
# (Ollama defaults: base http://127.0.0.1:11434/v1, model qwen3)
CHATAO_BOT_TOKEN=chtb_… npm start -w @chatao/openai-stream-bot-example

# offline mock instead of Ollama:
CHATAO_BOT_TOKEN=chtb_… OPENAI_MOCK=1 npm start -w @chatao/openai-stream-bot-example
```

Against a Render deployment (or any remote OpenAI-compatible API):

```bash
CHATAO_WS_URL=wss://<chatao-server>.onrender.com/ws \
CHATAO_BOT_TOKEN=chtb_… \
OPENAI_BASE_URL=https://api.openai.com/v1 \
OPENAI_API_KEY=sk-… \
OPENAI_MODEL=gpt-4o-mini \
npm start -w @chatao/openai-stream-bot-example
```

## Smoke

Needs a running server. Uses a **mock** OpenAI stream by default (`OPENAI_MOCK=1`).

```bash
npm run dev:server   # other terminal
npm run smoke:openai-stream
```

Set `OPENAI_SMOKE_LIVE=1` to exercise a live Completions stream (Ollama defaults work without `OPENAI_API_KEY`; set a key + base/model for other providers).
