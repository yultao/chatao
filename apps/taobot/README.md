# @chatao/taobot

Independent Taobot process that speaks **Protocol v1** against Chatao Server. Ships the host client, **Runtime adapters** (Echo / Agentao / Claude Code), Phase 3 **Relay**, and **BotSession** resume.

## What it does

1. Open WebSocket → `bot.connect` / `bot.connected`
2. `bot.register` / `bot.registered` (profile separate from auth)
3. Fetch durable memberships (`GET /api/bots/me/rooms`) + optional `CHATAO_ROOM_ID` → `room.join` each
4. Receive `message.new`; send `message.send`
5. Publish Runtime Events via `event.publish` (not chat history)
6. Persist/resume `BotSession` (`lastSeenMessageId`, `runtimeSessionId`, …) over HTTP
7. Heartbeat (~25s) + reconnect with `resumeSessionId`; re-fetch memberships and **re-`room.join`** after every reconnect

### Auto-act rule

- All room bots **receive** every public `message.new`.
- Auto-act only when `shouldAutoAct()` is true: bot `autoAct` (`mention` \| `always` from `CHATAO_BOT_AUTO_ACT`) after the room override (`always` \| `mention` \| `decide` on `message.new`), structured mentions, human continuity, no self-trigger, not busy, collaboration depth under cap.
- After restart, messages at/before `BotSession.lastSeenMessageId` are skipped.

### Runtimes (`CHATAO_BOT_ROLE`)

| Role | Adapter | Live |
| --- | --- | --- |
| `echo` | Echo (protocol test) | Always |
| `agentao` | Agentao HTTP | When `AGENTAO_API_KEY` + client wired |
| `claude` | Claude Code CLI | When `claude` / `CLAUDE_CODE_BIN` present |
| `relay` | Phase 3 Claude-stub | Always |

## Run locally

```bash
# terminal 1 — server (seeds admin + English / Hub / Chain / Dev Team / Docs rooms + bot stubs)
npm install
npm run build
npm run dev:server

# terminal 2 — mint a bot token in the UI (echo is not in the minimal seed), then:
CHATAO_BOT_TOKEN=chtb_… \
CHATAO_BOT_NAME=echo \
CHATAO_BOT_ROLE=echo \
CHATAO_BOT_DESCRIPTION='Echo protocol test' \
CHATAO_ROOM_ID=room_seed_english \
npm run dev -w @chatao/taobot
```

Local-dev openai-stream tokens (`Grammar` / `Concise` / `Enrich` / `Rephrase` / `Han` / `Eng`) are fixed in the server seed — **not for production**. See root [`README.md`](../../README.md).

### Smokes

```bash
npm run smoke:echo       # Human @Echo → Echo public reply
npm run smoke:auto-join  # Invite → stop → start without ROOM_ID → @mention reply
npm run smoke:collab     # Human → Relay → Echo → Relay
npm run smoke:sessions   # Echo BotSession lastSeen + restart resume + event stream
npm run smoke:claude     # Live Claude if CLI present; else honest SKIP
```

## Env

| Variable | Required | Description |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | UI/`POST /api/bots` (or seed openai tokens for `taobots/openai-stream-bot`) |
| `CHATAO_ROOM_ID` | no | Also join/ensure this room (memberships auto-joined) |
| `CHATAO_BOT_ROLE` | no | `echo` (default), `relay`, `agentao`, `claude` |
| `CHATAO_PEER_BOT_ID` | Relay | Echo bot id to mention |
| `CHATAO_URL` / `CHATAO_WS_URL` | no | Defaults to `127.0.0.1:8787` |
| `ECHO_TEXT_MENTION` | no | `1` enables `@Name` text fallback (Echo) |
| `AGENTAO_API_KEY` | Agentao live | Never invent; stub without it |
| `AGENTAO_API_BASE_URL` | no | Agentao API base |
| `AGENTAO_AGENT_ID` | no | Agent / deployment id |
| `CLAUDE_CODE_BIN` | no | Claude CLI path (default `claude`) |
| `CLAUDE_CODE_ARGS` | no | Extra CLI args |
| `ANTHROPIC_API_KEY` | if CLI needs it | Never invent |

## Layout

```
apps/taobot/
├── src/
│   ├── index.ts
│   ├── client.ts          # Protocol v1 WS host (+ publishEvent)
│   ├── runtime-host.ts    # auto-act + session resume + streams
│   ├── sessions.ts        # BotSession HTTP client
│   ├── runtimes/          # echo | agentao | claude-code
│   ├── echo.ts / relay.ts
│   ├── auto-act.ts
│   ├── config.ts
│   └── envelope.ts
├── scripts/
│   ├── smoke-echo.ts
│   ├── smoke-collab.ts
│   ├── smoke-sessions.ts
│   └── smoke-claude.ts
└── README.md
```

See [`docs/runtimes-phase4.md`](../../docs/runtimes-phase4.md).
