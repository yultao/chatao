# Echo bot example (`@chatao/sdk`)

Minimal third-party bot that speaks Protocol v1 through `@chatao/sdk` only — no server changes required.

For the fuller host (runtimes, BotSession, Relay), see [`apps/taobot`](../../apps/taobot).

## Run

```bash
# terminal 1
npm run dev:server

# terminal 2 — provision a bot token via POST /api/bots (or the UI), invite it into a room, then:
CHATAO_BOT_TOKEN=chtb_… npm start -w @chatao/echo-bot-example
```

`CHATAO_ROOM_ID` is **optional**. After connect, the bot calls `GET /api/bots/me/rooms` and `room.join`s each durable membership (from invite / prior join). If `CHATAO_ROOM_ID` is set, that room is also joined/ensured.

Mention the bot with a structured `@mention` from the web UI or another bot; Echo replies and waits for the `message.new` ACK.

## Soft reconnect

On disconnect the SDK reconnects with `resumeSessionId` when known, re-registers, re-fetches memberships, and re-`room.join`s every tracked room.
