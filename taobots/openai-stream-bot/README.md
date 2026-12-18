# OpenAI stream bot example (`@chatao/sdk`)

Third-party bot that streams an OpenAI-compatible Chat Completions response into Chatao:

1. Auto-act (this bot's `mention` / `always`, after the room `mention` / `decide` override, or a human follow-up without @) → start a turn
2. `event.publish` `thinking`, then incremental `status` frames with `data.stream` / `data.text` (Runtime Event stream — not chat history)
3. One durable `message.send` with the full reply

Name is `CHATAO_BOT_NAME`. Role, duty, capabilities, and reply policy are the server bot row. After connect, the standing system prompt is that duty (or a short fallback when the row is blank). Model, base URL, and API key stay in `OPENAI_*`. The process does not read `NOTES.md` / `CLAUDE.md`. Empty / `[SILENT]` model output stays silent (no durable chat message).

Uses `@chatao/sdk` only — no server changes required.

Defaults target **local Ollama** (`http://127.0.0.1:11434/v1`, model `qwen3`). Set `OPENAI_MOCK=1` for an offline mock stream.

Local seed bots: `Grammar` / `Concise` / `Enrich` / `Rephrase` / `Chinese` / `English` / `Teacher` in `room_seed_english` (Glass); `Brief` / `Outline` / `Compose` / `Polish` in `room_seed_chain` (Chain); `Dispatcher` / `Survey` / `Researcher` / `Reviewer` in `room_seed_collect` (Collect); `Worker` / `Checker` in `room_seed_check` (Check); `Baotao` in `room_seed_robotao` (Robotao) — see root README + `scripts/start-all.sh`. Glass, Chain, Collect, and Check share one `OPENAI_*` block. Baotao does not: `start-all.sh` sets that process's `OPENAI_MODEL`, `OPENAI_BASE_URL`, and `OPENAI_API_KEY` from `BAOTAO_OPENAI_MODEL`, `BAOTAO_OPENAI_BASE_URL`, and `BAOTAO_OPENAI_API_KEY`.

## Env

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | Local seed e.g. `chtb_local_dev_rephrase_do_not_use_in_prod` |
| `CHATAO_ROOM_ID` | no | Optional; durable invite memberships are auto-joined via `GET /api/bots/me/rooms` |
| `CHATAO_WS_URL` | no | Default `ws://127.0.0.1:8787/ws` |
| `CHATAO_URL` | no | HTTP origin (derived from WS URL if unset) |
| `CHATAO_BOT_NAME` | no | Display name announced on `bot.register`. Default `OpenAiStream` |
| `OPENAI_API_KEY` | no | Env overrides. With default Ollama base, absent key → placeholder `ollama` (live). Non-Ollama bases need a real key or mock. |
| `OPENAI_BASE_URL` | no | Default `http://127.0.0.1:11434/v1` (Ollama OpenAI-compatible) |
| `OPENAI_MODEL` | no | Default `qwen3` |
| `OPENAI_MOCK=1` | no | Force offline mock (does not call the model) |

## Run (local)

```bash
# easiest: npm run bootstrap:local  (server + client + Glass + Chain + Collect + Check + Robotao + Devs + Minutes + Specs + Design + Pulls)
# openai rooms only: BOOTSTRAP_ROOMS=english|chain|collect|check|baotao bash scripts/start-all.sh

# or manual:
npm run dev:server   # terminal 1 — wipe apps/server/data/chatao.sqlite first after seed changes
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_rephrase_do_not_use_in_prod \
CHATAO_BOT_NAME="$REPHRASE_NAME" \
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
