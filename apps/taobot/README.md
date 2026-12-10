# @chatao/taobot

Independent Taobot process that speaks **Protocol v1** against Chatao Server. Ships the host client plus **Echo** and **Relay** (Phase 3 Claude-stub) bots.

## What it does

1. Open WebSocket → `bot.connect` / `bot.connected`
2. `bot.register` / `bot.registered` (profile separate from auth)
3. `room.join` for configured rooms; receive `message.new`; send `message.send`
4. Heartbeat (~25s) + reconnect with `resumeSessionId`; **re-`room.join`** after every reconnect (soft reconnect)

### Auto-act rule (Phase 3)

- All room bots **receive** every public `message.new`.
- Auto-act only when `shouldAutoAct()` is true: structured `mentions` include this bot, not self-trigger, not busy, collaboration depth under cap.
- Server advertises `collaborationDepth` on `message.new`; handlers pass it through.
- Optional Echo-only: `ECHO_TEXT_MENTION=1` also matches `@BotName` in text.

### Relay (Claude-stub)

- Human `@Relay` → Relay `@Echo` (ask validation)
- Echo replies and mentions Relay → Relay continues publicly (does **not** re-@Echo)

## Run locally

```bash
# terminal 1 — server
npm install
npm run build
npm run dev:server

# terminal 2 — Echo
export CHATAO_BOT_TOKEN='chtb_…'
export CHATAO_ROOM_ID='room_…'
export CHATAO_BOT_ROLE=echo
npm run dev -w @chatao/taobot

# terminal 3 — Relay
export CHATAO_BOT_TOKEN='chtb_…'   # Relay's token
export CHATAO_ROOM_ID='room_…'
export CHATAO_BOT_ROLE=relay
export CHATAO_PEER_BOT_ID='bot_…'  # Echo's id
export CHATAO_BOT_NAME=Relay
npm run dev -w @chatao/taobot
```

### Smokes

```bash
npm run smoke:echo     # Human @Echo → Echo public reply
npm run smoke:collab   # Human → Relay → Echo → Relay chain
```

## Env

| Variable | Required | Description |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | yes | Bot token from `POST /api/bots` |
| `CHATAO_ROOM_ID` | for bots | Room to join |
| `CHATAO_BOT_ROLE` | no | `echo` (default) or `relay` |
| `CHATAO_PEER_BOT_ID` | Relay | Echo bot id to mention |
| `CHATAO_PEER_BOT_NAME` | no | Default `Echo` |
| `CHATAO_URL` / `CHATAO_WS_URL` | no | Defaults to `127.0.0.1:8787` |
| `CHATAO_BOT_NAME` | no | Defaults by role |
| `ECHO_TEXT_MENTION` | no | `1` enables `@Name` text fallback (Echo) |

## Layout

```
apps/taobot/
├── src/
│   ├── index.ts      # CLI entry (echo | relay)
│   ├── client.ts     # Protocol v1 WS host
│   ├── auto-act.ts   # Shared mention / anti-noise gate
│   ├── echo.ts
│   ├── relay.ts
│   ├── config.ts
│   └── envelope.ts
├── scripts/
│   ├── smoke-echo.ts
│   └── smoke-collab.ts
└── README.md
```
