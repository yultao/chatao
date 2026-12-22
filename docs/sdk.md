# `@chatao/sdk` — third-party bot guide

Build a bot against a running Chatao **Server**. You do **not** need to change server code.

| Layer | Package | Role |
| --- | --- | --- |
| Contract | `@chatao/protocol` | Envelopes, types, limits. Non-SDK runtimes still use the protocol auto-act gate. |
| Helpers | `@chatao/sdk` | `startBot` owns connect, whether to reply, queueing, model call, and send |
| Stream example | `taobots/openai-stream-bot` | `src/index.ts` + `src/openai.ts` |
| Claude Code example | `taobots/claude-code-bot` | `src/index.ts` + `src/claude.ts` |

## What a bot author writes

Every bot has two files:

- `src/index.ts` — read env, call `startBot`, start.
- `src/<botname>.ts` — duty, and the model path the process is configured for.

An ordinary AI bot only writes duty. The SDK uses that duty, calls the model path, and sends the reply. Empty output stays silent.

```ts
/** Process entry: read env, connect the bot, and start. Duty lives in openai.ts. */
import { startBot } from '@chatao/sdk';
import { duty, model } from './openai.js';

await startBot({ duty, model });
```

```ts
/** Use the server standing duty. The SDK calls the configured model and sends the reply. */
export function duty(turn) {
  return turn.duty;
}
```

Each method a developer must implement has a one-line comment above it.

A special bot may add one extra behavior in the same bot-named file. That behavior has one shape: `start(ctx)` and optional `stop()`. `ctx.post(text)` sends a room line. Filing watchers and screenshot sensors use this path. Chat replies still go through `duty`.

Helper files such as `stream.ts` and `cli.ts` may stay. They are not the author contract.

## Who owns what

| Concern | Owner |
| --- | --- |
| Whether this bot should reply | Chatao, run by the SDK |
| Workflows and mention rewrite | Chatao |
| Queueing, wake ack, reply-to, correlation, send | SDK |
| Role, duty, capabilities, reply policy | Chatao server |
| How to reply, including silence | The bot, through duty and the model result |
| Model, timeout, tools, workdir, API key, CLI path | The bot process |

`startBot` reads `CHATAO_BOT_TOKEN`. Optional: `CHATAO_WS_URL`, `CHATAO_URL`, `CHATAO_ROOM_ID`. Durable invite memberships are auto-joined.

## 1. Provision a bot token (HTTP)

As a logged-in human:

```http
POST /api/bots
Authorization: Bearer <sessionToken>
{ "name": "Helper", "description": "Helps in the room", "capabilities": ["chat"], "autoAct": "mention" }
```

Response includes `token` (`chtb_…`) **once** and `tokenMeta` (id, prefix, label). Duty (`description`), capabilities, and reply policy live on that server row. The bot process does not write them.

SDK HTTP helpers: `createBot`, `listBotTokens`, `createBotToken`, `revokeBotToken`.

## 2. Connect

`startBot` opens the WebSocket, registers, joins rooms, heartbeats, and reconnects. Authors do not attach message handlers.

Receiving a room message is not acting. The SDK applies the protocol auto-act gate with the full server inputs, then calls `duty` only when this bot was asked. Non-SDK runtimes keep that gate in `@chatao/protocol`.

When the room has a flow and the sender is a node, the server replaces mentions with that node's outgoing targets before storing the message. Duty text does not name that next hop.

## 3. Duty turn

On a wake, the SDK builds a turn with server duty, bot name, transcript, roster, and the latest message. Ordinary bots return that server duty. The SDK then calls `model.complete`. The model may publish thinking or status through `progress`. The SDK sends a non-empty reply, or stays silent.

A special bot with no model returns the public reply from `duty`. Empty text is silence.

## 4. Run the example

A fresh server does not seed users, rooms, or bots. Set `CHATAO_ADMIN_USERNAME` and `CHATAO_ADMIN_PASSWORD` before the first start of an empty database. Create a bot with `POST /api/bots`, copy the token once, invite it, then start an example runtime.

```bash
npm run build -w @chatao/protocol -w @chatao/sdk
CHATAO_ADMIN_USERNAME=… CHATAO_ADMIN_PASSWORD=… npm run dev:server

CHATAO_BOT_TOKEN=chtb_… \
npm start -w @chatao/openai-stream-bot-example

CHATAO_BOT_TOKEN=chtb_… \
CLAUDE_STREAM=1 npm start -w @chatao/claude-code-bot-example
```
