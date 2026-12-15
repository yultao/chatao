# Claude Code bot example (`@chatao/sdk`)

Third-party bot that wraps the local **Claude Code CLI** (`claude`) as a Chatao participant:

1. `@mention` → auto-act
2. Spawn non-interactive `claude -p "…" --output-format json` (or `stream-json` when `CLAUDE_STREAM=1`)
3. Resume later turns with `-r <session_id>` from prior JSON / BotSession
4. Optional `event.publish` thinking + status / tool deltas while streaming (ephemeral Runtime Events — thinking is not stored as chat); one durable `message.send` for the final answer

### Live thinking body (important)

Partial **thinking** chrome (the monospace body under **Thinking**) only updates when Claude Code’s `stream-json` feed includes Anthropic-style thinking frames:

| Shape | Source |
| --- | --- |
| `stream_event` → `content_block_delta` → `delta.type: "thinking_delta"` | Token stream (`--include-partial-messages`) |
| `assistant` / `message` content block `type: "thinking"` | Completed block (also after partials) |

Those frames are **extended thinking / reasoning traces**. They are reliable on **Anthropic** models with thinking enabled. On **`CHATAO_CLAUDE_PROVIDER=ollama`**, Claude Code treats Ollama as a third-party provider and typically **omits** the Anthropic `thinking` request field; whether Ollama then emits `thinking_delta` depends on the model’s default thinking support. Many local models (including default `qwen3`) often produce **text / tool frames only** — so you will see a clear **Thinking…** status (plus tool/status text when tools run), but **no growing reasoning body**. That is not a client parse miss; there were no thinking tokens to show.

Uses `@chatao/sdk` only — no server changes required. For the fuller host adapter, see [`apps/taobot`](../../apps/taobot) (`CHATAO_BOT_ROLE=claude`).

## Prerequisite

Install the [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code) so `claude` is on `PATH` (or set `CLAUDE_BIN` / `CLAUDE_CODE_BIN`).

**Provider** is a single env switch (`CHATAO_CLAUDE_PROVIDER`) — no `.env` / NOTES fallbacks. `scripts/dev-up.sh` defaults to **ollama** for Dev Team (Designer / Developer / Tester) and Doc Analysis (Reader / Questioner).

| Mode | How |
| --- | --- |
| Ollama Anthropic-compat | `CHATAO_CLAUDE_PROVIDER=ollama` — child gets documented `ANTHROPIC_BASE_URL` + `ANTHROPIC_AUTH_TOKEN=ollama` + empty `ANTHROPIC_API_KEY` (skips `/login`), and `claude --model <CHATAO_CLAUDE_MODEL>` (default `qwen3`) |
| Anthropic | unset or `CHATAO_CLAUDE_PROVIDER=anthropic` — inherits your normal `ANTHROPIC_*` / `claude login`; does **not** force base URL / auth / `--model` |

Without the binary, the process still starts in **mock** mode (`CLAUDE_MOCK` implied) so Protocol wiring can be exercised offline.

## Env

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | Local seed: Designer/Developer/Tester/Reader/Questioner tokens, or mint via UI / `POST /api/bots` |
| `CHATAO_BOT_NAME` | no | Display name |
| `CHATAO_BOT_DESCRIPTION` | no | Standing duty injected into the Claude prompt (authoritative) |
| `CHATAO_ROOM_ID` | no | Optional; durable invite memberships are auto-joined |
| `CHATAO_WS_URL` | no | Default `ws://127.0.0.1:8787/ws` |
| `CHATAO_URL` | no | HTTP origin (derived from WS URL if unset) |
| `CHATAO_CLAUDE_PROVIDER` | no | `ollama` \| `anthropic` — only switch for Claude backend (`dev-up.sh` defaults to `ollama`) |
| `CHATAO_CLAUDE_MODEL` | no | Ollama only; default `qwen3` → `--model` |
| `CHATAO_CLAUDE_OLLAMA_BASE_URL` | no | Ollama only; default `http://127.0.0.1:11434` → child `ANTHROPIC_BASE_URL` |
| `CLAUDE_BIN` / `CLAUDE_CODE_BIN` | no | Default `claude` |
| `CLAUDE_WORKDIR` / `CHATAO_WORKDIR` | no | Child `cwd` (default `process.cwd()`). Prefer a **per-bot** dir such as `$HOME/Taobots/taobot_<slug>`. Work is **serialized per workdir** (one in-flight CLI). |
| `CLAUDE_STREAM=1` | no | Prefer `--output-format stream-json --include-partial-messages` + live `event.publish` thinking/status/tool deltas; else one-shot `json`. Thinking **body** still requires model `thinking_delta` / `thinking` blocks (see above). |
| `CLAUDE_VERBOSE` | no | Pass `--verbose` (default **on** for stream-json — Claude Code requires it with `--print --output-format stream-json`; set `0` to disable) |
| `CLAUDE_TIMEOUT_MS` | no | Kill hung child (default `600000`) |
| `CHATAO_BOT_AUTO_ACT` | no | `mention` (default) \| `always`. A room `autoActPolicy` can override this. |
| `CLAUDE_ALLOWED_TOOLS` | no | Space/comma list → `--allowedTools …` |
| `CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS=1` | no | **Dangerous:** adds `--dangerously-skip-permissions` (bypasses tool prompts). Use only in an isolated sandbox / trusted workdir. |
| `CLAUDE_MOCK=1` | no | Force offline mock even when `claude` is installed |
| `ANTHROPIC_*` | anthropic live | Inherited as-is when provider=`anthropic`; overridden by the bot when provider=`ollama` |

## Run (local)

Local bootstrap seeds **Designer / Developer / Tester** into `room_seed_dev_team` and **Reader / Questioner** into `room_seed_doc_analysis`, and starts them via `scripts/dev-up.sh`. Manual Dev Team run:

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

Manual Doc Analysis (`Reader`):

```bash
eval "$(npx tsx scripts/emit-doc-analysis-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_reader_do_not_use_in_prod \
CHATAO_BOT_NAME="$READER_NAME" \
CHATAO_BOT_ROLE="$READER_ROLE" \
CHATAO_BOT_DESCRIPTION="$READER_DESC" \
CHATAO_BOT_CAPABILITIES="$READER_CAPS" \
CHATAO_BOT_AUTO_ACT=mention \
CHATAO_ROOM_ID=room_seed_doc_analysis \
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

## Ollama example

Same binary; only the provider switch changes (equivalent to the manual shell form):

```bash
CHATAO_CLAUDE_PROVIDER=ollama \
CHATAO_CLAUDE_MODEL=qwen3 \
CHATAO_BOT_TOKEN=chtb_… \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

Manual equivalent the bot applies for the child:

```bash
ANTHROPIC_BASE_URL=http://127.0.0.1:11434 \
ANTHROPIC_AUTH_TOKEN=ollama \
ANTHROPIC_API_KEY="" \
claude --model qwen3 -p "…" --output-format json
```

`scripts/dev-up.sh` passes `CHATAO_CLAUDE_PROVIDER` / `CHATAO_CLAUDE_MODEL` through to Dev Team bots (default **`ollama`**). If that Ollama base is unreachable, bootstrap sets `CLAUDE_MOCK=1` (same idea as English `OPENAI_MOCK`). Per-bot sandbox workdirs default `CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS=1` so non-interactive turns do not hang on tool prompts.

## CLI shape

Non-interactive (no TTY):

```text
claude -p "<user text>" --output-format json|stream-json [--verbose] [--model <name>] [-r <session_id>] \
  [--allowedTools …] [--dangerously-skip-permissions]
```

`--verbose` is required by current Claude Code when using `--print` + `stream-json` (without it the CLI exits immediately). The bot defaults `--verbose` on for stream-json (`CLAUDE_VERBOSE=0` to opt out). `--model` is added only when `CHATAO_CLAUDE_PROVIDER=ollama`.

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
