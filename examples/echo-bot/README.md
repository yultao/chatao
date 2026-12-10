# Echo bot example (`@chatao/sdk`)

Minimal third-party bot that speaks Protocol v1 through `@chatao/sdk` only — no server changes required.

For the fuller host (runtimes, BotSession, Relay), see [`apps/taobot`](../../apps/taobot).

## Run

```bash
# terminal 1
npm run dev:server

# terminal 2 — provision a bot token via POST /api/bots (or the smoke helpers), then:
CHATAO_BOT_TOKEN=chtb_… CHATAO_ROOM_ID=room_… npm start -w @chatao/echo-bot-example
```

Mention the bot with a structured `@mention` from the web UI or another bot; Echo replies and waits for the `message.new` ACK.
