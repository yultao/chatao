# OpenAI stream bot example (`@chatao/sdk`)

Third-party bot that streams an OpenAI (or compatible) Chat Completions response into Chatao:

1. `@mention` → auto-act
2. `event.publish` `thinking`, then incremental `status` frames with `data.stream` / `data.text` (Runtime Event stream — not chat history)
3. One durable `message.send` with the full reply

Uses `@chatao/sdk` only — no server changes required.

## Env

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | `chtb_…` |
| `CHATAO_ROOM_ID` | no | Optional; durable invite memberships are auto-joined via `GET /api/bots/me/rooms` |
| `CHATAO_WS_URL` | no | Default `ws://127.0.0.1:8787/ws` |
| `CHATAO_URL` | no | HTTP origin (derived from WS URL if unset) |
| `CHATAO_BOT_NAME` | no | Default `OpenAiStream` |
| `OPENAI_API_KEY` | for live | Absent → offline **mock** stream |
| `OPENAI_BASE_URL` | no | OpenAI-compatible base URL |
| `OPENAI_MODEL` | no | Default `gpt-4o-mini` |
| `OPENAI_MOCK=1` | no | Force mock even when a key is set |

## Run (local)

```bash
# terminal 1
npm run dev:server

# terminal 2 — provision a bot (UI or POST /api/bots), invite it into a room, then:
CHATAO_BOT_TOKEN=chtb_… npm start -w @chatao/openai-stream-bot-example
```

Against a Render deployment:

```bash
CHATAO_WS_URL=wss://<chatao-server>.onrender.com/ws \
CHATAO_BOT_TOKEN=chtb_… \
OPENAI_API_KEY=sk-… \
npm start -w @chatao/openai-stream-bot-example
```

## Smoke

Needs a running server. Uses a **mock** OpenAI stream by default (no API key).

```bash
npm run dev:server   # other terminal
npm run smoke:openai-stream
```

Set `OPENAI_API_KEY` + `OPENAI_SMOKE_LIVE=1` to exercise a live Completions stream in smoke (optional).
