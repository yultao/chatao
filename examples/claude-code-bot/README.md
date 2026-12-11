# Claude Code bot example (`@chatao/sdk`)

Third-party bot that wraps the local **Claude Code CLI** (`claude`) as a Chatao participant:

1. `@mention` → auto-act
2. Spawn non-interactive `claude -p "…" --output-format json` (or `stream-json` when `CLAUDE_STREAM=1`)
3. Resume later turns with `-r <session_id>` from prior JSON / BotSession
4. Optional `event.publish` status deltas while streaming; one durable `message.send` for the final answer

Uses `@chatao/sdk` only — no server changes required. For the fuller host adapter, see [`apps/taobot`](../../apps/taobot) (`CHATAO_BOT_ROLE=claude`).

## Prerequisite

Install the [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code) so `claude` is on `PATH` (or set `CLAUDE_BIN` / `CLAUDE_CODE_BIN`). Auth via whatever the CLI expects (`ANTHROPIC_API_KEY`, `claude login`, etc.) — this bot inherits `process.env`.

Without the binary, the process still starts in **mock** mode (`CLAUDE_MOCK` implied) so Protocol wiring can be exercised offline.

## Env

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | Local seed: Designer/Developer/Tester tokens, or mint via UI / `POST /api/bots` |
| `CHATAO_BOT_NAME` | no | Display name |
| `CHATAO_BOT_DESCRIPTION` | no | Standing duty injected into the Claude prompt (authoritative) |
| `CHATAO_ROOM_ID` | no | Optional; durable invite memberships are auto-joined |
| `CHATAO_WS_URL` | no | Default `ws://127.0.0.1:8787/ws` |
| `CHATAO_URL` | no | HTTP origin (derived from WS URL if unset) |
| `CLAUDE_BIN` / `CLAUDE_CODE_BIN` | no | Default `claude` |
| `CLAUDE_WORKDIR` / `CHATAO_WORKDIR` | no | Child `cwd` (default `process.cwd()`). Prefer a **per-bot** dir such as `$HOME/Taobots/taobot_<slug>`. Work is **serialized per workdir** (one in-flight CLI). |
| `CLAUDE_STREAM=1` | no | Prefer `--output-format stream-json` + live `event.publish` deltas; else one-shot `json` |
| `CLAUDE_VERBOSE` | no | Pass `--verbose` (default **on** for stream-json — Claude Code requires it with `--print --output-format stream-json`; set `0` to disable) |
| `CLAUDE_TIMEOUT_MS` | no | Kill hung child (default `120000`) |
| `CHATAO_BOT_AUTO_ACT` | no | `mention` (default + continuity) \| `always` |
| `CLAUDE_ALLOWED_TOOLS` | no | Space/comma list → `--allowedTools …` |
| `CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS=1` | no | **Dangerous:** adds `--dangerously-skip-permissions` (bypasses tool prompts). Use only in an isolated sandbox / trusted workdir. |
| `CLAUDE_MOCK=1` | no | Force offline mock even when `claude` is installed |
| `ANTHROPIC_*` | for live | Inherited by the child process |

## Run (local)

Local bootstrap seeds **Designer / Developer / Tester** into `room_seed_dev_team` and starts them via `scripts/dev-up.sh`. Manual run:

```bash
# terminal 1
npm run dev:server

# terminal 2
eval "$(npx tsx scripts/emit-dev-team-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_designer_do_not_use_in_prod \
CHATAO_BOT_NAME="$DESIGNER_NAME" \
CHATAO_BOT_ROLE="$DESIGNER_ROLE" \
CHATAO_BOT_DESCRIPTION="$DESIGNER_DESC" \
CHATAO_BOT_CAPABILITIES="$DESIGNER_CAPS" \
CHATAO_BOT_AUTO_ACT=mention \
CHATAO_ROOM_ID=room_seed_dev_team \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

Streaming + resume workdir example:

```bash
CHATAO_BOT_TOKEN=chtb_local_dev_developer_do_not_use_in_prod \
CHATAO_BOT_NAME=Developer \
CHATAO_BOT_DESCRIPTION='…full Developer duty…' \
CLAUDE_STREAM=1 \
CLAUDE_WORKDIR=$HOME/Taobots/taobot_developer \
npm start -w @chatao/claude-code-bot-example
```

Against a Render deployment (create a real bot token in the UI — never reuse local-dev tokens):

```bash
CHATAO_WS_URL=wss://<chatao-server>.onrender.com/ws \
CHATAO_BOT_TOKEN=chtb_… \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

## CLI shape

Non-interactive (no TTY):

```text
claude -p "<user text>" --output-format json|stream-json [--verbose] [-r <session_id>] \
  [--allowedTools …] [--dangerously-skip-permissions]
```

`--verbose` is required by current Claude Code when using `--print` + `stream-json` (without it the CLI exits immediately). Bootstrap / `dev-up.sh` sets `CLAUDE_VERBOSE=1`.

`session_id` from the JSON / stream-json result is stored as `BotSession.runtimeSessionId` (`PUT /api/bots/me/sessions/:roomId`) and reused as `-r` on the next turn in that room.

## Smoke

Needs a running server for the Protocol path. If `claude` is missing and mock is not forced, smoke exits `0` with an honest **SKIP**.

```bash
npm run dev:server   # other terminal

# SKIP when CLI absent:
npm run smoke:claude-code

# Optional mock Protocol path (no CLI):
CLAUDE_MOCK=1 npm run smoke:claude-code

# Optional live CLI (when installed):
CLAUDE_SMOKE_LIVE=1 npm run smoke:claude-code
```
