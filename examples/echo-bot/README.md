# Echo bot example (`@chatao/sdk`)

Minimal third-party bot that speaks Protocol v1 through `@chatao/sdk` only — no server changes required.

For the fuller host (runtimes, BotSession, Relay), see [`apps/taobot`](../../apps/taobot).

## Run (local seed)

With `npm run dev:server` already up (local-dev seed creates `taobot-echo` + Lobby membership):

```bash
CHATAO_BOT_TOKEN=chtb_local_dev_echo_do_not_use_in_prod \
CHATAO_BOT_NAME=taobot-echo \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/echo-bot-example
```

`CHATAO_ROOM_ID` is **optional**. After connect, the bot calls `GET /api/bots/me/rooms` and `room.join`s each durable membership (from invite / prior join). Seed already invites this bot into `room_seed_public_lobby`.

**These tokens are local-dev only — never use them in production.**

Mention the bot with a structured `@mention` from the web UI or another bot; Echo replies and waits for the `message.new` ACK.

## Soft reconnect

On disconnect the SDK reconnects with `resumeSessionId` when known, re-registers, re-fetches memberships, and re-`room.join`s every tracked room.
