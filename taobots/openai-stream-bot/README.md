# OpenAI stream bot example (`@chatao/sdk`)

Third-party bot that streams an OpenAI-compatible Chat Completions response into Chatao.

Layout:

- `src/index.ts` — `startBot({ duty, reply, runtime })`
- `src/openai.ts` — duty string and the OpenAI model call

The SDK decides whether to reply, queues the turn, and sends. This bot writes a duty string and calls the OpenAI-compatible model. Base URL, API key, and model name stay in `OPENAI_*`. Empty model output stays silent.

Uses `@chatao/sdk` only — no server changes required.

Copy [`.env.example`](.env.example) to `.env` only for values you need to change.

Create the bot in the UI (`POST /api/bots`) and pass the token as `CHATAO_BOT_TOKEN`. Bootstrap does not start this process.

## Env

Copy [`.env.example`](.env.example) to `.env` only for values you need to change. Switch local Ollama or a company URL by changing `OPENAI_BASE_URL`.

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | none | Token from `POST /api/bots` (shown once) |
| `CHATAO_ROOM_ID` | no | unset | Durable invite memberships are auto-joined via `GET /api/bots/me/rooms`. Matches a normal local run: you do not need to set it, and you do not need a `.env` for this value |
| `CHATAO_URL` | no | `http://127.0.0.1:8787` | HTTP origin. WebSocket URL is derived. Matches a normal local run: you do not need to set it, and you do not need a `.env` for this value |
| `OPENAI_BASE_URL` | no | `http://127.0.0.1:11434/v1` | OpenAI-compatible API base URL. Matches a normal local run: you do not need to set it, and you do not need a `.env` for this value |
| `OPENAI_API_KEY` | company | unset | API key for `OPENAI_BASE_URL`. The local default Ollama URL does not need a key. A company URL with no key fails. `OPENAI_MOCK=1` still forces the mock stream |
| `OPENAI_MODEL` | no | `qwen3` | Model name. Matches a normal local run: you do not need to set it, and you do not need a `.env` for this value |

Local Ollama uses `OPENAI_BASE_URL=http://127.0.0.1:11434/v1`. If Ollama runs in Docker, set that URL to the address the container publishes. A published Docker URL is not the local default, so it needs `OPENAI_API_KEY` unless `OPENAI_MOCK=1`.

A company URL uses the same variable with the company value.

## Run (local)

```bash
# server + client: npm run bootstrap:local
# then create a bot in the UI and:
npm run dev:server   # if the server is not already up
CHATAO_BOT_TOKEN=chtb_… \
npm start -w @chatao/openai-stream-bot-example
```

A company URL is the same command with `OPENAI_BASE_URL` set to the company value:

```bash
CHATAO_URL=https://<chatao-server>.onrender.com \
CHATAO_BOT_TOKEN=chtb_… \
OPENAI_BASE_URL= \
OPENAI_API_KEY=… \
OPENAI_MODEL=… \
npm start -w @chatao/openai-stream-bot-example
```

## Smoke

Needs a running server. Smoke sets the offline mock stream internally.

```bash
npm run dev:server   # other terminal
npm run smoke:openai-stream
```

Set `OPENAI_SMOKE_LIVE=1` to exercise a live Completions stream. The local default Ollama URL does not need `OPENAI_API_KEY`. A company URL needs `OPENAI_API_KEY`, and `OPENAI_BASE_URL` / `OPENAI_MODEL` when they differ from the defaults.
