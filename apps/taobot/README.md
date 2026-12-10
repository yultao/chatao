# @chatao/taobot

Independent Taobot process that speaks **Protocol v1** against Chatao Server. Phase 2 ships the host client plus **Echo Bot**.

## What it does

1. Open WebSocket → `bot.connect` / `bot.connected`
2. `bot.register` / `bot.registered` (profile separate from auth)
3. `room.join` for configured rooms; receive `message.new`; send `message.send`
4. Heartbeat (~25s) + reconnect with `resumeSessionId`; **re-`room.join`** after every reconnect (soft reconnect)

### Echo reply rule (Phase 2)

- **Primary:** reply publicly when `shouldAutoAct()` is true — structured `mentions` include this bot, not self-trigger.
- **Smoke convenience:** set `ECHO_TEXT_MENTION=1` to also reply when message text contains `@BotName` (case-insensitive). Prefer structured mentions for real bots; Phase 3 hardens mention / chain limits.

Echo does **not** implement full collaboration-chain depth tracking beyond the protocol helper defaults.

## Run locally

Provision a bot token via the HTTP API (requires a logged-in human), then start Taobot:

```bash
# terminal 1 — server
npm install
npm run build
npm run dev:server

# terminal 2 — create user/room/bot (example with curl), then:
export CHATAO_BOT_TOKEN='chtb_…'   # from POST /api/bots (shown once)
export CHATAO_ROOM_ID='room_…'
export CHATAO_BOT_NAME='Echo'      # optional
# export ECHO_TEXT_MENTION=1       # optional Phase 2 text fallback
npm run start -w @chatao/taobot
# or: npm run dev -w @chatao/taobot
```

### End-to-end smoke (Echo reply visible on WS)

With the server already running:

```bash
npm run smoke:echo
# or: npm run smoke -w @chatao/taobot
```

Expect: `SMOKE OK — Echo connected, joined room, and posted a public reply`.

## Env

| Variable | Required | Description |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | Bot token from `POST /api/bots` |
| `CHATAO_ROOM_ID` | for Echo | Room to join (comma-list also via `CHATAO_ROOM_IDS`) |
| `CHATAO_URL` | no | Default `http://127.0.0.1:8787` |
| `CHATAO_WS_URL` | no | Default derived from `CHATAO_URL` + `/ws` |
| `CHATAO_BOT_NAME` | no | Default `Echo` |
| `ECHO_TEXT_MENTION` | no | `1` enables `@Name` text fallback |

## Layout

```
apps/taobot/
├── src/
│   ├── index.ts      # CLI entry
│   ├── client.ts     # Protocol v1 WS host
│   ├── echo.ts       # Echo reply handler
│   ├── config.ts
│   └── envelope.ts
├── scripts/
│   └── smoke-echo.ts
└── README.md
```
