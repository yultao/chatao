# OpenAI stream bot example (`@chatao/sdk`)

Third-party bot that streams an OpenAI-compatible Chat Completions response into Chatao.

Layout:

- `src/index.ts` — `startBot({ duty, reply, runtime })`
- `src/openai.ts` — duty string and the OpenAI model call

The SDK decides whether to reply, queues the turn, and sends. This bot writes a duty string and calls the OpenAI-compatible model. Base URL, API key, and model name stay in `OPENAI_*`. Empty model output stays silent.

Uses `@chatao/sdk` only — no server changes required.

Copy [`.env.example`](.env.example) to `.env` and set every required value. There are no defaults: a missing value is a startup error naming it.

Create the bot in the UI (`POST /api/bots`) and pass the token as `CHATAO_BOT_TOKEN`. Bootstrap does not start this process.

## Env

Copy [`.env.example`](.env.example) to `.env` and set every required value. Switch local Ollama or a company URL by changing `OPENAI_BASE_URL`.

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_URL` | yes | Server HTTP origin. WebSocket URL is derived. No default |
| `CHATAO_BOT_TOKEN` | yes | Token from `POST /api/bots` (shown once) |
| `CHATAO_ROOM_ID` | no | Unset = durable invite memberships are auto-joined via `GET /api/bots/me/rooms` |
| `OPENAI_BASE_URL` | yes | OpenAI-compatible API base URL, e.g. `http://127.0.0.1:11434/v1` for local Ollama |
| `OPENAI_MODEL` | yes | Model name, e.g. `qwen3` |
| `OPENAI_API_KEY` | yes | API key for `OPENAI_BASE_URL`. Local Ollama: set the placeholder it accepts, e.g. `ollama`. `OPENAI_MOCK=1` forces the offline mock stream instead |

If Ollama runs in Docker, set `OPENAI_BASE_URL` to the address the container publishes. A company URL uses the same variables with the company values.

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
CHATAO_URL=http://127.0.0.1:8787 npm run smoke:openai-stream
```

Set `OPENAI_SMOKE_LIVE=1` plus explicit `OPENAI_BASE_URL` / `OPENAI_MODEL` / `OPENAI_API_KEY` to exercise a live Completions stream.
