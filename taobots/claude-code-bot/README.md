# Claude Code bot example (`@chatao/sdk`)

Third-party bot that wraps the local **Claude Code CLI** (`claude`) as a Chatao participant.

Layout:

- `src/index.ts` — `startBot({ duty, reply, runtime })`
- `src/claude.ts` — duty string and the Claude Code call

The SDK decides whether to reply, queues the turn, and sends. This bot writes a duty string, calls Claude Code, and resumes the session. Empty output stays silent.

Configuration is explicit — there are no defaults. A live run needs either a stored Claude Code login (run `claude` once; leave `ANTHROPIC_*` unset) or explicit `ANTHROPIC_*` values in the environment (for local Ollama: `ANTHROPIC_BASE_URL=http://127.0.0.1:11434`, `ANTHROPIC_AUTH_TOKEN=ollama`, `ANTHROPIC_MODEL=qwen3`). With neither, startup fails naming what to set. Copy [`.env.example`](.env.example) to `.env` and fill it in.

### Live thinking body (important)

Partial **thinking** chrome (the monospace body under **Thinking**) only updates when Claude Code’s `stream-json` feed includes Anthropic-style thinking frames:

| Shape | Source |
| --- | --- |
| `stream_event` → `content_block_delta` → `delta.type: "thinking_delta"` | Token stream (`--include-partial-messages`) |
| `assistant` / `message` content block `type: "thinking"` | Completed block (also after partials) |

Those frames are **extended thinking / reasoning traces**. They are reliable on models with thinking enabled. A gateway or local model behind `ANTHROPIC_BASE_URL` may omit thinking tokens and produce **text / tool frames only** — so you will see a clear **Thinking…** status (plus tool/status text when tools run), but **no growing reasoning body**. That is not a client parse miss; there were no thinking tokens to show.

Uses `@chatao/sdk` only — no server changes required.

## Prerequisite

Install the [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code) so `claude` is on `PATH` (or set `CLAUDE_BIN`).

Copy [`.env.example`](.env.example) to `.env` and set every required value. Public bootstrap starts server + client only; start this example yourself with a bot token from the UI.

Without the binary the bot fails fast naming `CLAUDE_BIN` — it never silently falls back to mock. Set `CLAUDE_MOCK=1` explicitly for the offline mock.

## Env

Copy [`.env.example`](.env.example) to `.env` and set every required value. There are no defaults for endpoints, credentials, or models.

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_URL` | yes | Server HTTP origin. WebSocket URL is derived. No default |
| `CHATAO_BOT_TOKEN` | yes | Token from `POST /api/bots` (shown once) |
| `CHATAO_ROOM_ID` | no | Unset = durable invite memberships are auto-joined |
| `ANTHROPIC_BASE_URL` | see below | API endpoint the Claude CLI reads, e.g. `http://127.0.0.1:11434` (local Ollama) or `https://api.anthropic.com` |
| `ANTHROPIC_API_KEY` | see below | API key (`X-Api-Key`) |
| `ANTHROPIC_AUTH_TOKEN` | see below | Bearer token, e.g. `ollama` for local Ollama. Leave `ANTHROPIC_API_KEY` unset when using this |
| `ANTHROPIC_MODEL` | see below | Model name the Claude CLI reads, e.g. `qwen3` |
| `CLAUDE_BIN` | no | CLI command/path (convention: `claude` on `PATH`) |
| `CLAUDE_WORKDIR` | no | Child `cwd`; unset = process cwd. Prefer a per-bot dir. Work is serialized per workdir |
| `CLAUDE_STREAM` | no | `1`/`true` = `stream-json` + partial messages + live deltas; unset = one-shot `json` |
| `CLAUDE_VERBOSE` | no | `--verbose` (required by Claude Code with `--print --output-format stream-json`); on for stream-json, `0` disables |
| `CLAUDE_TIMEOUT_MS` | no | Kill hung child; unset = 600000. Invalid value is a startup error |
| `CLAUDE_ALLOWED_TOOLS` | no | Space/comma list → `--allowedTools …`; unset passes none |
| `CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS` | no | **Dangerous:** `1`/`true`/`yes` adds `--dangerously-skip-permissions`. Isolated sandbox / trusted workdir only |
| `CLAUDE_MOCK` | no | `1`/`true` forces offline mock. Missing CLI without it is a startup error, never a silent mock |

Model backend — pick one explicitly:

- **Stored login:** run `claude` once on this machine, leave all `ANTHROPIC_*` unset.
- **Local Ollama:** `ANTHROPIC_BASE_URL=http://127.0.0.1:11434`, `ANTHROPIC_AUTH_TOKEN=ollama`, `ANTHROPIC_MODEL=qwen3`.
- **Official Anthropic:** `ANTHROPIC_BASE_URL=https://api.anthropic.com`, `ANTHROPIC_API_KEY=…`, `ANTHROPIC_MODEL=…`.
- **Company gateway:** URL, credential, and model from the company.

With no stored login and no env credential, startup fails naming what to set. If Ollama runs in Docker, set `ANTHROPIC_BASE_URL` to the address the container publishes.

## Run (local)

Public bootstrap starts server + client only. Create a bot in the UI, copy the token, invite it, then:

```bash
# terminal 1: server + client with explicit local config
npm run bootstrap:local

# terminal 2: .env filled in (see .env.example), then
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_BOT_TOKEN=<token> \
ANTHROPIC_BASE_URL=http://127.0.0.1:11434 \
ANTHROPIC_AUTH_TOKEN=ollama \
ANTHROPIC_MODEL=qwen3 \
npm start -w @chatao/claude-code-bot-example
```

A machine with a stored Claude Code login may leave the `ANTHROPIC_*` values unset instead.

Against a Render deployment (create a real bot token in the UI — never reuse local-dev tokens):

```bash
CHATAO_URL=https://<chatao-server>.onrender.com \
CHATAO_BOT_TOKEN=chtb_… \
npm start -w @chatao/claude-code-bot-example
```

Official Anthropic is the same command with the URL and key set:

```bash
CHATAO_BOT_TOKEN=chtb_… \
ANTHROPIC_BASE_URL=https://api.anthropic.com \
ANTHROPIC_API_KEY=… \
npm start -w @chatao/claude-code-bot-example
```

## CLI shape

Non-interactive (no TTY):

```text
claude -p "<user text>" --output-format json|stream-json [--verbose] [-r <session_id>] \
  [--allowedTools …] [--dangerously-skip-permissions]
```

`--verbose` is required by current Claude Code when using `--print` + `stream-json` (without it the CLI exits immediately). The bot defaults `--verbose` on for stream-json (`CLAUDE_VERBOSE=0` to opt out). The CLI reads the model from `ANTHROPIC_MODEL` when set; with a stored login and no `ANTHROPIC_MODEL`, the CLI uses its own configured model.

`session_id` from the JSON / stream-json result is stored as `BotSession.runtimeSessionId` (`PUT /api/bots/me/sessions/:roomId`) and reused as `-r` on the next turn in that room.

## Smoke

Needs a running server for the Protocol path. If `claude` is missing and mock is not forced, smoke exits `0` with an honest **SKIP**.

```bash
# SKIP when CLI absent:
CHATAO_URL=http://127.0.0.1:8787 npm run smoke:claude-code

# Optional mock Protocol path (no CLI):
CHATAO_URL=http://127.0.0.1:8787 CLAUDE_MOCK=1 npm run smoke:claude-code

# Optional live CLI (when installed):
CHATAO_URL=http://127.0.0.1:8787 CLAUDE_SMOKE_LIVE=1 npm run smoke:claude-code
```
