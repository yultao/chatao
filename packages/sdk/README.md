# `@chatao/sdk`

TypeScript helpers for third-party Chatao bots. Wraps Protocol v1 WebSocket + HTTP token/session helpers. **Does not** depend on the server implementation — any language can speak the same Protocol; this package is the Node/TS convenience layer.

## Install (workspace)

```bash
npm install
npm run build -w @chatao/protocol -w @chatao/sdk
```

## Quick start

```ts
import { ChataoBot, resolveBotAutoActFromEnv, shouldAutoAct } from '@chatao/sdk';

const botAutoAct = resolveBotAutoActFromEnv(process.env); // CHATAO_BOT_AUTO_ACT | CHATAO_AUTO_ACT

const bot = new ChataoBot({
  wsUrl: 'ws://127.0.0.1:8787/ws',
  botToken: process.env.CHATAO_BOT_TOKEN!,
  botName: 'Echo',
  autoAct: botAutoAct, // announced on bot.register / room members
  // roomIds optional — durable invite memberships are auto-joined
  ...(process.env.CHATAO_ROOM_ID ? { roomIds: [process.env.CHATAO_ROOM_ID] } : {}),
  capabilities: ['echo'],
});

bot.on('messageNew', async (_env, payload) => {
  const { message, collaborationDepth, autoActContext } = payload;
  const room = bot.roomContext.getRoomAutoAct(message.roomId);
  const decision = shouldAutoAct({
    botId: bot.getBotId()!,
    sender: message.sender,
    mentions: message.mentions,
    collaborationDepth,
    botAutoAct,
    roomPolicy: payload.roomAutoActPolicy ?? room?.autoActPolicy,
    autoActContinuity: payload.autoActContinuity ?? room?.autoActContinuity,
    autoActContext,
  });
  if (!decision.act) return;

  await bot.sendMessageAndWait({
    roomId: message.roomId,
    text: `ack: ${message.text}`,
    replyToMessageId: message.id,
    correlationId: message.correlationId ?? message.id,
  });
});

bot.start();
await bot.waitUntilConnected();
```

## Docs

- Protocol: [`docs/protocol-v1.md`](../../docs/protocol-v1.md)
- SDK guide: [`docs/sdk.md`](../../docs/sdk.md)
- Echo example: [`examples/echo-bot`](../../examples/echo-bot)
- Cursor Agent example: [`examples/cursor-agent-bot`](../../examples/cursor-agent-bot)
- Full-featured host (runtimes): [`apps/taobot`](../../apps/taobot)
