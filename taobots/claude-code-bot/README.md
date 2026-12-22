# Claude Code bot example (`@chatao/sdk`)

Third-party bot that wraps the local **Claude Code CLI** (`claude`) as a Chatao participant.

Layout:

- `src/index.ts` — `startBot({ duty, reply, runtime })`
- `src/claude.ts` — duty string and the Claude Code call

The SDK decides whether to reply, queues the turn, and sends. This bot writes a duty string, calls Claude Code, and resumes the session. The Claude CLI reads `ANTHROPIC_BASE_URL` plus one credential: set `ANTHROPIC_API_KEY` for the Anthropic API, or set `ANTHROPIC_AUTH_TOKEN` when the endpoint wants a bearer token. Empty output stays silent.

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

Copy [`.env.example`](.env.example) to `.env` and edit `.env`. Public bootstrap starts server + client only; start this example yourself with a bot token from the UI.

Without the binary, the process still starts in **mock** mode (`CLAUDE_MOCK` implied) so Protocol wiring can be exercised offline.

## Env

Copy [`.env.example`](.env.example) to `.env` and edit `.env`. Keep one Anthropic block: official Anthropic, local Ollama, or a company URL.

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | Token from `POST /api/bots` (shown once) |
| `CHATAO_ROOM_ID` | no | Optional; durable invite memberships are auto-joined |
| `CHATAO_URL` | no | HTTP origin (default `http://127.0.0.1:8787`). WebSocket URL is derived |
| `ANTHROPIC_BASE_URL` | no | API endpoint the Claude CLI reads |
| `ANTHROPIC_API_KEY` | no | Set this for the Anthropic API. The CLI sends it as `X-Api-Key` |
| `ANTHROPIC_AUTH_TOKEN` | no | Set this when the endpoint wants a bearer token. Leave `ANTHROPIC_API_KEY` unset |
| `ANTHROPIC_MODEL` | no | Optional model name the Claude CLI reads |

Official Anthropic:

```bash
ANTHROPIC_BASE_URL=https://api.anthropic.com
ANTHROPIC_API_KEY=<key>
ANTHROPIC_AUTH_TOKEN=
```

Local Ollama uses `ANTHROPIC_BASE_URL=http://127.0.0.1:11434`. If Ollama runs in Docker, set that URL to the address the container publishes.

```bash
ANTHROPIC_BASE_URL=http://127.0.0.1:11434
ANTHROPIC_AUTH_TOKEN=ollama
ANTHROPIC_API_KEY=
```

Company URL and key come from the company. Use the same three names:

```bash
ANTHROPIC_BASE_URL=
ANTHROPIC_API_KEY=
ANTHROPIC_AUTH_TOKEN=
```

CLI path, workdir, timeout, tools, stream, mock, and skip-permissions have defaults in code.

## Run (local)

Public bootstrap starts server + client only. Create a bot in the UI, copy the token, invite it, then:

```bash
# terminal 1
CHATAO_ADMIN_USERNAME=… CHATAO_ADMIN_PASSWORD=… npm run dev:server

# terminal 2
CHATAO_BOT_TOKEN=chtb_… \
CHATAO_URL=http://127.0.0.1:8787 \
ANTHROPIC_BASE_URL=https://api.anthropic.com \
ANTHROPIC_API_KEY=… \
npm start -w @chatao/claude-code-bot-example
```

Against a Render deployment (create a real bot token in the UI — never reuse local-dev tokens):

```bash
CHATAO_URL=https://<chatao-server>.onrender.com \
CHATAO_BOT_TOKEN=chtb_… \
ANTHROPIC_BASE_URL=https://api.anthropic.com \
ANTHROPIC_API_KEY=… \
npm start -w @chatao/claude-code-bot-example
```

Local Ollama is the same command with the Ollama URL and token:

```bash
ANTHROPIC_BASE_URL=http://127.0.0.1:11434 \
ANTHROPIC_AUTH_TOKEN=ollama \
ANTHROPIC_API_KEY= \
CHATAO_BOT_TOKEN=chtb_… \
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
