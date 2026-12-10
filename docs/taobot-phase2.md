# Taobot Phase 2 — Host + Echo Bot

Independent bot process that speaks Protocol v1 against Chatao Server.

## Done criteria

Echo connects to a running server, joins a room, receives a mentioned message, and posts a public reply visible via WebSocket (`npm run smoke:echo`).

## Behavior

| Step | Wire |
| --- | --- |
| Auth | `bot.connect` → `bot.connected` |
| Profile | `bot.register` → `bot.registered` |
| Room | `room.join` → `room.joined`; re-join after reconnect |
| Chat | receive `message.new`; send `message.send` |
| Liveness | `heartbeat` ~25s; reconnect with `resumeSessionId` |

### Echo reply rule

1. **Primary:** `shouldAutoAct()` from `@chatao/protocol` (structured mention of this bot; no self-trigger).
2. **Phase 2 smoke option:** `ECHO_TEXT_MENTION=1` also matches `@BotName` in text.

Full mention auto-act chain depth / busy orchestration: see Phase 3 (`docs/mention-phase3.md`).

## Run

```bash
npm install && npm run build
npm run dev:server

# provision token via POST /api/bots, then:
CHATAO_BOT_TOKEN=chtb_… CHATAO_ROOM_ID=room_… npm run dev:taobot

# or automated smoke:
npm run smoke:echo
```

## Gaps (next phases)

- Collaboration chain depth tracking beyond helper defaults
- Server-side auto-act enforcement / in-flight busy UX for durable message replies
- `@chatao/sdk` packaging; Claude / Agentao runtimes
- Presence offline fan-out polish; token rotation UX
