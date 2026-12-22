# Claude Code bot example (`@chatao/sdk`)

Third-party bot that wraps the local **Claude Code CLI** (`claude`) as a Chatao participant.

Layout:

- `src/index.ts` — `startBot({ duty, reply, runtime })`
- `src/claude.ts` — duty string and the Claude Code call

The SDK decides whether to reply, queues the turn, and sends. This bot writes a duty string, calls Claude Code, and resumes the session. The Claude CLI reads `ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, and `ANTHROPIC_MODEL`. Home and office differ only by those values. CLI path, workdir, timeout, and tools stay in `CLAUDE_*`. Empty output stays silent.

### Live thinking body (important)

Partial **thinking** chrome (the monospace body under **Thinking**) only updates when Claude Code’s `stream-json` feed includes Anthropic-style thinking frames:

| Shape | Source |
| --- | --- |
| `stream_event` → `content_block_delta` → `delta.type: "thinking_delta"` | Token stream (`--include-partial-messages`) |
| `assistant` / `message` content block `type: "thinking"` | Completed block (also after partials) |

Those frames are **extended thinking / reasoning traces**. They are reliable on models with thinking enabled. A gateway or local model behind `ANTHROPIC_BASE_URL` may omit thinking tokens and produce **text / tool frames only** — so you will see a clear **Thinking…** status (plus tool/status text when tools run), but **no growing reasoning body**. That is not a client parse miss; there were no thinking tokens to show.

Uses `@chatao/sdk` only — no server changes required.

## Prerequisite

Install the [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code) so `claude` is on `PATH` (or set `CLAUDE_BIN` / `CLAUDE_CODE_BIN`).

Copy [`.env.example`](.env.example) and fill in the Anthropic variables the CLI already reads. Public bootstrap starts server + client only; start this example yourself with a bot token from the UI.

Without the binary, the process still starts in **mock** mode (`CLAUDE_MOCK` implied) so Protocol wiring can be exercised offline.

## Env

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | Token from `POST /api/bots` (shown once) |
| `CHATAO_ROOM_ID` | no | Optional; durable invite memberships are auto-joined |
| `CHATAO_WS_URL` | no | Default `ws://127.0.0.1:8787/ws` |
| `CHATAO_URL` | no | HTTP origin (derived from WS URL if unset) |
| `ANTHROPIC_BASE_URL` | no | API endpoint the Claude CLI reads. Change this URL for home vs office |
| `ANTHROPIC_API_KEY` | no | API key the Claude CLI reads, sent as `X-Api-Key` |
| `ANTHROPIC_AUTH_TOKEN` | no | Bearer token the Claude CLI reads, sent as `Authorization` |
| `ANTHROPIC_MODEL` | no | Model name the Claude CLI reads |
| `CLAUDE_BIN` / `CLAUDE_CODE_BIN` | no | Default `claude` |
| `CLAUDE_WORKDIR` / `CHATAO_WORKDIR` | no | Child `cwd` (default `process.cwd()`). Prefer a **per-bot** dir such as `$HOME/Taobots/taobot_<slug>`. Work is **serialized per workdir** (one in-flight CLI). |
| `CLAUDE_STREAM=1` | no | Prefer `--output-format stream-json --include-partial-messages` + live `event.publish` thinking/status/tool deltas; else one-shot `json`. Thinking **body** still requires model `thinking_delta` / `thinking` blocks (see above). |
| `CLAUDE_VERBOSE` | no | Pass `--verbose` (default **on** for stream-json — Claude Code requires it with `--print --output-format stream-json`; set `0` to disable) |
| `CLAUDE_TIMEOUT_MS` | no | Kill hung child (default `600000`) |
| `CLAUDE_ALLOWED_TOOLS` | no | Space/comma list → `--allowedTools …` |
| `CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS=1` | no | **Dangerous:** adds `--dangerously-skip-permissions` (bypasses tool prompts). Use only in an isolated sandbox / trusted workdir. |
| `CLAUDE_MOCK=1` | no | Force offline mock even when `claude` is installed |

## Run (local)

Public bootstrap starts server + client only. Create a bot in the UI, copy the token, invite it, then:

```bash
# terminal 1
CHATAO_ADMIN_USERNAME=… CHATAO_ADMIN_PASSWORD=… npm run dev:server

# terminal 2
CHATAO_BOT_TOKEN=chtb_… \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
ANTHROPIC_BASE_URL=https://api.anthropic.com \
ANTHROPIC_API_KEY=… \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

Streaming + resume workdir example:

```bash
CHATAO_BOT_TOKEN=chtb_… \
CLAUDE_STREAM=1 \
CLAUDE_WORKDIR=$HOME/Taobots/taobot_claude \
npm start -w @chatao/claude-code-bot-example
```

Against a Render deployment (create a real bot token in the UI — never reuse local-dev tokens):

```bash
CHATAO_WS_URL=wss://<chatao-server>.onrender.com/ws \
CHATAO_BOT_TOKEN=chtb_… \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

A different home or office endpoint is the same command with a different `ANTHROPIC_BASE_URL` (and the matching key or token):

```bash
ANTHROPIC_BASE_URL=http://127.0.0.1:11434 \
ANTHROPIC_AUTH_TOKEN=… \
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

`--verbose` is required by current Claude Code when using `--print` + `stream-json` (without it the CLI exits immediately). The bot defaults `--verbose` on for stream-json (`CLAUDE_VERBOSE=0` to opt out). The CLI reads the model from `ANTHROPIC_MODEL`.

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
