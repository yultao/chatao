# Curatao bot (`@chatao/curatao-bot`)

Archive classification for auto-exported timeline segments. Robotao is the archive room: **Baotao recalls, Curatao files.**

The chatao server is a pure chatroom — it holds no LLM. It captures every completed segment (human ask → bot round, after quiescence) as Markdown in `<exportDir>/_inbox` with `classification: null`. Curatao is the independent process that watches `_inbox` and files each segment:

1. Ask a local model (Ollama `qwen3` by default, OpenAI-compatible) which **existing** project folder under the export dir the segment belongs to — strict JSON, never inventing a folder.
2. Confidence ≥ 0.7 → move the file into that folder (atomic, never overwriting a different file) and record `classification: {folder, confidence, model, by: curatao, …}` in frontmatter.
3. Anything else (low confidence, invented folder, model down, bad JSON, no project folders yet) stays in `_inbox` with the attempt recorded in frontmatter, keyed by a content hash — so the same content is not re-classified in a loop, model failures retry with exponential backoff (`retryAfter`), and a late-reply re-export (new content, `classification: null` again) becomes classifiable again.

Room membership is identity/visibility: Curatao sits in Robotao (`bot_seed_curatao`, seeded `autoAct: mention`) and never chatters. Mention `@Curatao` for a filing status report (export dir, folders, pending count, last filing — no model call). Without `CHATAO_BOT_TOKEN` it still watches and files, just offline in the roster.

Single instance per export dir: `<exportDir>/.curatao.lock` (stale locks from dead pids are taken over; a live holder makes the second process exit).

## Env

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | no | Roster presence + mention replies. Local seed `chtb_local_dev_curatao_do_not_use_in_prod`. Unset = watcher only. |
| `CHATAO_ROOM_ID` | no | Optional; durable invite memberships are auto-joined. start-all pins `room_seed_robotao`. |
| `CHATAO_WS_URL` / `CHATAO_URL` | no | Defaults `ws://127.0.0.1:8787/ws` / derived. |
| `CURATAO_OPENAI_BASE_URL` / `CURATAO_OPENAI_MODEL` / `CURATAO_OPENAI_API_KEY` | no | Curatao's own endpoint; wins over `OPENAI_*`. Defaults: local Ollama `http://127.0.0.1:11434/v1`, model `qwen3`, no key. |
| `OPENAI_BASE_URL` / `OPENAI_MODEL` / `OPENAI_API_KEY` | no | Fallback following the other taobots. start-all unsets the shared block for this process, so a company gateway configured for Glass etc. never classifies silently — set `CURATAO_*` to point elsewhere. |
| `CHATAO_EXPORT_DIR` / `CHATAO_CONFIG` | no | Export dir resolved exactly like the server: `CHATAO_EXPORT_DIR` env > `~/.chatao/config.json` `exportDir` > `~/.chatao/exports`. Invalid config fails startup naming file + field, same as the server. |
| `CURATAO_SETTLE_MS` / `CURATAO_SCAN_MS` | no | Watcher tuning (defaults 2000 / 30000). |

## Run (local)

```bash
# easiest: npm run bootstrap:local  (starts Curatao with the Robotao bots;
# BOOTSTRAP_ROOMS=baotao starts just Baotao + Curatao + server + client)
# needs Ollama with qwen3 for live filing: ollama pull qwen3

# or manual (watcher + roster):
CHATAO_BOT_TOKEN=chtb_local_dev_curatao_do_not_use_in_prod \
CHATAO_ROOM_ID=room_seed_robotao \
npm start -w @chatao/curatao-bot

npm test -w @chatao/curatao-bot   # stub-model filing tests
```
