# Echo bot example (`@chatao/sdk`)

Minimal third-party bot that speaks Protocol v1 through `@chatao/sdk` only — no server changes required.

For the fuller host (runtimes, BotSession, Relay), see [`apps/taobot`](../../apps/taobot).

## Run (local)

Echo is **not** in the minimal local seed. With `npm run dev:server` up, mint a bot in the UI (or `POST /api/bots`), invite it into a room, then:

```bash
CHATAO_BOT_TOKEN=chtb_… \
CHATAO_BOT_NAME=echo \
CHATAO_ROOM_ID=room_seed_english \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/echo-bot-example
```

`CHATAO_ROOM_ID` is **optional** when the bot already has durable memberships. After connect, the bot calls `GET /api/bots/me/rooms` and `room.join`s each.

Mention the bot with a structured `@mention` from the web UI or another bot; Echo replies and waits for the `message.new` ACK.

## Soft reconnect

On disconnect the SDK reconnects with `resumeSessionId` when known, re-registers, re-fetches memberships, and re-`room.join`s every tracked room.
