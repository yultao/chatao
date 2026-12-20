# Curatao bot (`@chatao/curatao-bot`)

Archive curation for auto-exported timeline segments. Robotao is the archive room: **Baotao recalls, Curatao curates/files.**

Curatao is a **Claude Code bot**, like Devs/Minutes/Specs/Design/Pulls — not a direct model-API client, and never agentao (the company machine has none). Same per-machine switch as the other Claude bots:

- **Home:** `CHATAO_CLAUDE_PROVIDER=ollama` — Claude Code launched on local Ollama, `qwen3` by default (`CHATAO_CLAUDE_MODEL` / `CHATAO_CLAUDE_OLLAMA_BASE_URL`).
- **Company:** `CHATAO_CLAUDE_PROVIDER=anthropic` via repo-root `.env` — normal Claude Code login/`ANTHROPIC_*`.

The chatao server is a pure chatroom — it holds no LLM. It captures every completed segment (human ask → bot round, after quiescence) as Markdown in `<exportDir>/_inbox` with `classification: null`. Curatao's deterministic harness watches `_inbox` and does all mechanical work (settle debounce, atomic move, frontmatter, no-overwrite, retry/backoff, attempt recording); the only judgment call — which **existing** project folder, with what confidence — goes to Claude Code through the shared claude-code-bot runtime (`createClaudeRunner`), with Curatao's standing duty (server bots row) plus a narrow strict-JSON instruction in the prompt, so a weak home model only makes the folder/confidence call:

1. Confidence ≥ 0.7 → move the file into that folder (atomic, never overwriting a different file) and record `classification: {folder, confidence, model: claude-code/<provider>[/<model>], by: curatao, …}` in frontmatter.
2. Anything else (low confidence, invented folder, Claude unavailable/mock, bad JSON, no project folders yet) stays in `_inbox` with the attempt recorded in frontmatter, keyed by a content hash — so the same content is not re-classified in a loop, failures retry with exponential backoff (`retryAfter`), and a late-reply re-export (new content, `classification: null` again) becomes classifiable again. Mock mode (`CLAUDE_MOCK=1` or `claude` CLI missing) never files.

Room membership is identity/visibility: Curatao sits in Robotao (`bot_seed_curatao`, seeded `autoAct: mention`) and never chatters. Mention `@Curatao` for a curation status report (export dir, runtime, folders, pending count, last filing — no Claude call). Without `CHATAO_BOT_TOKEN` it still watches and files, just offline in the roster. A rename/duty edit in the client is DB-owned (seed is insert-only) and is never forced back.

Single instance per export dir: `<exportDir>/.curatao.lock` (stale locks from dead pids are taken over; a live holder makes the second process exit).

## Env

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | no | Roster presence + mention replies + duty prompt. Local seed `chtb_local_dev_curatao_do_not_use_in_prod`. Unset = watcher only. |
| `CHATAO_ROOM_ID` | no | Optional; durable invite memberships are auto-joined. start-all pins `room_seed_robotao`. |
| `CHATAO_WS_URL` / `CHATAO_URL` | no | Defaults `ws://127.0.0.1:8787/ws` / derived. |
| `CHATAO_CLAUDE_PROVIDER` | no | `ollama` (home; start-all default) or `anthropic` (company, via `.env`). Exactly the other Claude bots' switch. |
| `CHATAO_CLAUDE_MODEL` / `CHATAO_CLAUDE_OLLAMA_BASE_URL` | no | Ollama only; defaults `qwen3` / `http://127.0.0.1:11434`. |
| `CLAUDE_BIN` / `CLAUDE_WORKDIR` / `CHATAO_WORKDIR` / `CLAUDE_STREAM` / `CLAUDE_TIMEOUT_MS` / `CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS` / `CLAUDE_MOCK` / `ANTHROPIC_*` | no | The claude-code-bot env (see `taobots/claude-code-bot/src/cli.ts`). start-all launches Curatao like the other Claude bots: workdir `~/Taobots/taobot_curatao`, MCP config written there (empty server map, no skills — classification needs no tools), `CLAUDE_STREAM=1`, skip-permissions default on. `CLAUDE_TIMEOUT_MS` defaults to 180000 here (classification turns are short). |
| `CHATAO_EXPORT_DIR` / `CHATAO_CONFIG` | no | Export dir resolved exactly like the server: `CHATAO_EXPORT_DIR` env > `~/.chatao/config.json` `exportDir` > `~/.chatao/exports`. Invalid config fails startup naming file + field, same as the server. |
| `CURATAO_SETTLE_MS` / `CURATAO_SCAN_MS` | no | Watcher tuning (defaults 2000 / 30000). |

## Run (local)

```bash
# easiest: npm run bootstrap:local  (starts Curatao with the Robotao bots;
# BOOTSTRAP_ROOMS=baotao starts just Baotao + Curatao + server + client)
# home needs Ollama qwen3 + claude CLI: ollama pull qwen3

# or manual (watcher + roster), home Ollama-launched Claude Code:
CHATAO_BOT_TOKEN=chtb_local_dev_curatao_do_not_use_in_prod \
CHATAO_ROOM_ID=room_seed_robotao \
CHATAO_CLAUDE_PROVIDER=ollama \
CHATAO_WORKDIR=$HOME/Taobots/taobot_curatao \
npm start -w @chatao/curatao-bot

npm test -w @chatao/curatao-bot   # stubbed claude invocation filing tests
```
