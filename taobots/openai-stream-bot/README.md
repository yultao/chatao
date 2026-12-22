# OpenAI stream bot example (`@chatao/sdk`)

Third-party bot that streams an OpenAI-compatible Chat Completions response into Chatao.

Layout:

- `src/index.ts` — `startBot({ duty, reply, runtime })`
- `src/openai.ts` — duty string and the OpenAI model call

The SDK decides whether to reply, queues the turn, and sends. This bot writes a duty string and calls the OpenAI-compatible model. Base URL, API key, and model name stay in `OPENAI_*`. Home and office differ only by those values. Empty model output stays silent.

Uses `@chatao/sdk` only — no server changes required.

Copy [`.env.example`](.env.example) and fill in the values. Set `OPENAI_MOCK=1` for an offline mock stream.

Create the bot in the UI (`POST /api/bots`) and pass the token as `CHATAO_BOT_TOKEN`. Bootstrap does not start this process.

## Env

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | Token from `POST /api/bots` (shown once) |
| `CHATAO_ROOM_ID` | no | Optional; durable invite memberships are auto-joined via `GET /api/bots/me/rooms` |
| `CHATAO_WS_URL` | no | Default `ws://127.0.0.1:8787/ws` |
| `CHATAO_URL` | no | HTTP origin (derived from WS URL if unset) |
| `OPENAI_BASE_URL` | no | OpenAI-compatible API base URL. Default `http://127.0.0.1:11434/v1` |
| `OPENAI_API_KEY` | live | API key for `OPENAI_BASE_URL`. Without a key the bot uses the mock stream |
| `OPENAI_MODEL` | no | Model name. Default `qwen3` |
| `OPENAI_MOCK=1` | no | Force offline mock (does not call the model) |

## Run (local)

```bash
# server + client: npm run bootstrap:local
# then create a bot in the UI and:
npm run dev:server   # if the server is not already up
CHATAO_BOT_TOKEN=chtb_… \
OPENAI_BASE_URL=http://127.0.0.1:11434/v1 \
OPENAI_API_KEY=… \
OPENAI_MODEL=qwen3 \
npm start -w @chatao/openai-stream-bot-example

# offline mock:
OPENAI_MOCK=1 CHATAO_BOT_TOKEN=chtb_… \
  npm start -w @chatao/openai-stream-bot-example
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

Set `OPENAI_SMOKE_LIVE=1` to exercise a live Completions stream. Live needs `OPENAI_API_KEY`, and `OPENAI_BASE_URL` / `OPENAI_MODEL` when they differ from the defaults.
