# OpenAI stream bot example (`@chatao/sdk`)

Third-party bot that streams an OpenAI-compatible Chat Completions response into Chatao:

1. Auto-act (this bot's `mention` / `always`, after the room `always` / `mention` / `decide` override, or a human follow-up without @) → start a turn
2. `event.publish` `thinking`, then incremental `status` frames with `data.stream` / `data.text` (Runtime Event stream — not chat history)
3. One durable `message.send` with the full reply

Bot profile (name / role / description / capabilities / autoAct) is process env → `bot.register` only. Standing duty: `CHATAO_BOT_DESCRIPTION` is the primary system instruction (short default if unset). This example only reads `CHATAO_BOT_*` / `OPENAI_*` env — English / Hub / Chain bootstrap live in `scripts/emit-english-bot-env.ts`, `scripts/emit-hub-bot-env.ts`, and `scripts/emit-chain-bot-env.ts` (exported by `scripts/dev-up.sh`); server seed is token stubs + room invites only. Bot runtime does not read `NOTES.md` / `CLAUDE.md` or other duty files. Empty / `[SILENT]` model output stays silent (no durable chat message).

Uses `@chatao/sdk` only — no server changes required.

Defaults target **local Ollama** (`http://127.0.0.1:11434/v1`, model `qwen3`). Set `OPENAI_MOCK=1` for an offline mock stream.

Local seed bots: `Grammar` / `Concise` / `Enrich` / `Rephrase` / `Han` / `Eng` in `room_seed_english` (English); `Lead` / `Scout` / `Crafter` / `Critic` in `room_seed_hub` (Hub); `Brief` / `Outline` / `Compose` / `Polish` in `room_seed_chain` (Chain); `Dispatch` / `Survey` / `Review` in `room_seed_collect` (Collect) — see root README + `scripts/dev-up.sh`.

## Env

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | Local seed e.g. `chtb_local_dev_rephrase_do_not_use_in_prod` |
| `CHATAO_ROOM_ID` | no | Optional; durable invite memberships are auto-joined via `GET /api/bots/me/rooms` |
| `CHATAO_WS_URL` | no | Default `ws://127.0.0.1:8787/ws` |
| `CHATAO_URL` | no | HTTP origin (derived from WS URL if unset) |
| `CHATAO_BOT_NAME` | no | Default `OpenAiStream` |
| `CHATAO_BOT_ROLE` | no | Discovery role label (default `openai-stream`) |
| `CHATAO_BOT_DESCRIPTION` | no | Standing duty for the system prompt (short default if unset) |
| `OPENAI_API_KEY` | no | Env overrides. With default Ollama base, absent key → placeholder `ollama` (live). Non-Ollama bases need a real key or mock. |
| `OPENAI_BASE_URL` | no | Default `http://127.0.0.1:11434/v1` (Ollama OpenAI-compatible) |
| `OPENAI_MODEL` | no | Default `qwen3` |
| `OPENAI_MOCK=1` | no | Force offline mock (does not call the model) |

## Run (local)

```bash
# easiest: npm run bootstrap:local  (server + client + English + Hub + Chain + Dev Team + Docs)
# openai rooms only: BOOTSTRAP_ROOMS=english|hub|chain|collect bash scripts/dev-up.sh

# or manual:
npm run dev:server   # terminal 1 — wipe apps/server/data/chatao.sqlite first after seed changes
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_rephrase_do_not_use_in_prod \
CHATAO_BOT_NAME="$REPHRASE_NAME" \
CHATAO_BOT_ROLE="$REPHRASE_ROLE" \
CHATAO_BOT_DESCRIPTION="$REPHRASE_DESC" \
CHATAO_BOT_CAPABILITIES="$REPHRASE_CAPS" \
CHATAO_ROOM_ID=room_seed_english \
npm start -w @chatao/openai-stream-bot-example

# offline mock instead of Ollama:
OPENAI_MOCK=1 CHATAO_BOT_TOKEN=chtb_local_dev_rephrase_do_not_use_in_prod \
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

Set `OPENAI_SMOKE_LIVE=1` to exercise a live Completions stream (Ollama defaults work without `OPENAI_API_KEY`; set a key + base/model for other providers).
