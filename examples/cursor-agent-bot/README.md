# Cursor Agent bot example (`@chatao/sdk`)

Third-party bot that wraps the **Cursor CLI** (`agent` or `cursor-agent`) for Chatao rooms:

1. `@mention` → auto-act
2. Ensure a Cursor chat id (`create-chat` on first turn) and store it in `BotSession.runtimeSessionId`
3. `agent -p "<prompt>" --output-format stream-json|json --resume <chatId> …`
4. Stream frames → `event.publish` (`thinking` / `status`); final text → `message.send`
5. Per-workdir serial queue + spawn timeout; env inherited from the host process

Uses `@chatao/sdk` only — no server changes required.

## Env

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | `chtb_…` |
| `CHATAO_ROOM_ID` | no | Optional; durable invite memberships are auto-joined |
| `CHATAO_WS_URL` | no | Default `ws://127.0.0.1:8787/ws` |
| `CHATAO_URL` | no | HTTP origin (derived from WS URL if unset) |
| `CHATAO_BOT_NAME` | no | Default `CursorAgent` |
| `CURSOR_AGENT_BIN` | no | Override binary; else `agent` then `cursor-agent` on `PATH` |
| `CURSOR_WORKDIR` | no | `--workspace` (default: process cwd) |
| `CURSOR_MODEL` | no | `--model` |
| `CURSOR_FORCE=1` | no | `--force` (unattended approvals) |
| `CURSOR_YOLO=1` | no | `--yolo` |
| `CURSOR_TRUST` | no | Default on → `--trust` |
| `CURSOR_WORKTREE` | no | `1` → `--worktree`; or a name → `--worktree <name>` |
| `CURSOR_OUTPUT_FORMAT` | no | `stream-json` (default) or `json` |
| `CURSOR_STREAM_PARTIAL` | no | Default on with `stream-json` → `--stream-partial-output` |
| `CURSOR_TIMEOUT_MS` | no | Default `600000` |
| `CURSOR_EXTRA_ARGS` | no | Extra space-separated CLI args |

Auth is whatever the Cursor CLI already uses (`agent login` / `CURSOR_API_KEY`); this example does not invent credentials.

## Run (local)

```bash
# terminal 1
npm run dev:server

# terminal 2 — provision a bot (UI or POST /api/bots), invite it into a room, then:
CHATAO_BOT_TOKEN=chtb_… \
CURSOR_WORKDIR=/path/to/project \
CURSOR_FORCE=1 \
npm start -w @chatao/cursor-agent-bot-example
```

Against a Render deployment:

```bash
CHATAO_WS_URL=wss://<chatao-server>.onrender.com/ws \
CHATAO_BOT_TOKEN=chtb_… \
CURSOR_WORKDIR=/path/to/project \
CURSOR_FORCE=1 \
npm start -w @chatao/cursor-agent-bot-example
```

## Smoke

Exits **0 with `SMOKE SKIP`** when the Cursor CLI binary is missing (or when the CLI is present but the Chatao server is down).

```bash
npm run smoke:cursor-agent
```

With `agent`/`cursor-agent` on `PATH` and a running server, smoke proves auto-join, stream `event.publish`, final `message.send`, and `BotSession.runtimeSessionId` resume across two turns.
