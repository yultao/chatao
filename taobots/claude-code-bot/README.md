# Claude Code bot example (`@chatao/sdk`)

Third-party bot that wraps the local **Claude Code CLI** (`claude`) as a Chatao participant.

Layout:

- `src/index.ts` — `startBot({ duty, reply, runtime })`
- `src/claude.ts` — duty string and the Claude Code call

The SDK decides whether to reply, queues the turn, and sends. This bot writes a duty string, calls Claude Code, and resumes the session. Empty output stays silent.

A normal local run needs no `.env`. When `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, and `ANTHROPIC_MODEL` are unset and Claude Code has no stored login, this bot defaults them to local Ollama: `http://127.0.0.1:11434`, token `ollama`, empty API key, and model `qwen3`. A value in the environment overrides the matching default. Copy [`.env.example`](.env.example) to `.env` only for overrides.

If Claude Code already has a stored login, those defaults are not applied. The CLI keeps that login instead of local Ollama and `qwen3`. A machine with no login uses the Ollama defaults and does not ask for a Claude login.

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

Copy [`.env.example`](.env.example) to `.env` only for values you need to change. Public bootstrap starts server + client only; start this example yourself with a bot token from the UI. Local Ollama defaults apply with no `.env`.

Without the binary, the process still starts in **mock** mode (`CLAUDE_MOCK` implied) so Protocol wiring can be exercised offline.

## Env

Copy [`.env.example`](.env.example) to `.env` only for values you need to change. `.env` is only for overrides.

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | none | Token from `POST /api/bots` (shown once) |
| `CHATAO_ROOM_ID` | no | unset | Durable invite memberships are auto-joined. Matches a normal local run: you do not need to set it, and you do not need a `.env` for this value |
| `CHATAO_URL` | no | `http://127.0.0.1:8787` | HTTP origin. WebSocket URL is derived. Matches a normal local run: you do not need to set it, and you do not need a `.env` for this value |
| `ANTHROPIC_BASE_URL` | no | `http://127.0.0.1:11434` | Local Ollama URL when unset and Claude Code has no stored login. A stored login leaves this unset so the CLI keeps that login. A value in the environment overrides the default |
| `ANTHROPIC_API_KEY` | no | empty | Empty when unset and Claude Code has no stored login, so the CLI skips `/login`. A stored login leaves this unset. Set this for the Anthropic API. The CLI sends it as `X-Api-Key` |
| `ANTHROPIC_AUTH_TOKEN` | no | `ollama` | Local Ollama bearer token when unset and Claude Code has no stored login. A stored login leaves this unset. Set this when the endpoint wants a bearer token. Leave `ANTHROPIC_API_KEY` unset |
| `ANTHROPIC_MODEL` | no | `qwen3` | Local model when unset and Claude Code has no stored login. A stored login leaves this unset so the CLI keeps its own model. The Claude CLI reads `ANTHROPIC_MODEL`. A value in the environment overrides the default |
| `CLAUDE_BIN` | no | `claude` | Matches a normal local run: you do not need to set it, and you do not need a `.env` for this value |
| `CLAUDE_WORKDIR` | no | `process.cwd()` | Child `cwd` on this machine. Prefer a **per-bot** dir such as `$HOME/Taobots/taobot_<slug>`. Work is **serialized per workdir** (one in-flight CLI). The process cwd matches a normal local run: you do not need to set it, and you do not need a `.env` for this value |
| `CLAUDE_STREAM` | no | unset (`json`) | `1` or `true` prefers `--output-format stream-json --include-partial-messages` + live `event.publish` thinking/status/tool deltas; else one-shot `json`. Thinking **body** still requires model `thinking_delta` / `thinking` blocks (see above). Unset matches a normal local run: you do not need to set it, and you do not need a `.env` for this value |
| `CLAUDE_VERBOSE` | no | on for stream-json, otherwise off | Pass `--verbose` (Claude Code requires it with `--print --output-format stream-json`; set `0` to disable). Matches a normal local run: you do not need to set it, and you do not need a `.env` for this value |
| `CLAUDE_TIMEOUT_MS` | no | `600000` | Kill hung child. Matches a normal local run: you do not need to set it, and you do not need a `.env` for this value |
| `CLAUDE_ALLOWED_TOOLS` | no | unset | Space/comma list → `--allowedTools …`. Unset passes no `--allowedTools`. Matches a normal local run: you do not need to set it, and you do not need a `.env` for this value |
| `CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS` | no | unset (off) | **Dangerous:** `1`, `true`, or `yes` adds `--dangerously-skip-permissions` (bypasses tool prompts). Use only in an isolated sandbox / trusted workdir. Unset matches a normal local run: you do not need to set it, and you do not need a `.env` for this value |
| `CLAUDE_MOCK` | no | unset | `1` or `true` forces offline mock even when `claude` is installed. Unset uses mock only when the CLI is missing. Matches a normal local run with the CLI installed: you do not need to set it, and you do not need a `.env` for this value |

Unset names use the defaults in the table. Override only the names you need to change.

Official Anthropic override:

```bash
ANTHROPIC_BASE_URL=https://api.anthropic.com
ANTHROPIC_API_KEY=<key>
ANTHROPIC_AUTH_TOKEN=
```

If Ollama runs in Docker, set `ANTHROPIC_BASE_URL` to the address the container publishes.

A stored Claude Code login needs no Anthropic override. Company URL and key, when used instead of that login, use the same names:

```bash
ANTHROPIC_BASE_URL=
ANTHROPIC_API_KEY=
ANTHROPIC_AUTH_TOKEN=
```

CLI path, workdir, timeout, tools, stream, mock, and skip-permissions use the defaults in the table above.

## Run (local)

Public bootstrap starts server + client only. Create a bot in the UI, copy the token, invite it, then:

```bash
# terminal 1
CHATAO_ADMIN_USERNAME=… CHATAO_ADMIN_PASSWORD=… npm run dev:server

# terminal 2
CHATAO_BOT_TOKEN=chtb_… \
npm start -w @chatao/claude-code-bot-example
```

That local command uses the Ollama defaults when Claude Code has no stored login. A machine with a stored login keeps that login.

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

`--verbose` is required by current Claude Code when using `--print` + `stream-json` (without it the CLI exits immediately). The bot defaults `--verbose` on for stream-json (`CLAUDE_VERBOSE=0` to opt out). The CLI reads the model from `ANTHROPIC_MODEL` (default `qwen3` when unset and there is no stored login).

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
