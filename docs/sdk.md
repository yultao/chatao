# `@chatao/sdk` — third-party bot guide

Build a bot against a running Chatao **Server**. You do **not** need to change server code.

| Layer | Package | Role |
| --- | --- | --- |
| Contract | `@chatao/protocol` | Envelopes, types, limits. Non-SDK runtimes still use the protocol auto-act gate. |
| Helpers | `@chatao/sdk` | `startBot` owns connect, whether to reply, queueing, and send |
| Stream example | `taobots/openai-stream-bot` | `src/index.ts` + `src/openai.ts` |
| Claude Code example | `taobots/claude-code-bot` | `src/index.ts` + `src/claude.ts` |

## What a bot author writes

Every bot has two files:

- `src/index.ts` — import the bot file, call `startBot`.
- `src/<botname>.ts` — duty string, and the model call this process is configured for.

An ordinary AI bot writes a duty string, or leaves duty unset so the server duty is used. The bot-named file calls its own model and returns the public reply. Empty output stays silent.

```ts
import { startBot } from '@chatao/sdk';
import { duty, reply, runtime } from './openai.js';

await startBot({ duty, reply, runtime: runtime() });
```

```ts
/** Standing duty this bot follows. Empty uses the server duty. */
export const duty = '你是会议记录员。有人问纪要时，用三句话回答。';

/** When chatao asks this bot to act, call the OpenAI model and return the reply or stay silent. */
export async function reply(turn) {
  // Call the OpenAI-compatible model this process is configured for.
  return answer;
}
```

Each method a developer must implement has a one-line comment above it.

A special bot may add one fixed `start()` in the same bot-named file. Chat replies still go through `reply`.

Helper files such as `stream.ts` and `cli.ts` may stay. They are not the author contract.

## Who owns what

| Concern | Owner |
| --- | --- |
| Whether this bot should reply | Chatao, run by the SDK |
| Workflows and mention rewrite | Chatao |
| Queueing, wake ack, reply-to, correlation, send | SDK |
| Role, capabilities, reply policy | Chatao server |
| Duty string, or the server duty when the bot leaves it unset | The bot file, or the server row |
| How to reply, including silence and the model call | The bot-named file |
| Model name, base URL, API key, CLI path, timeout, workdir | The bot process |

`startBot` requires `CHATAO_BOT_TOKEN` and `CHATAO_URL` (or the `token` / `url` options) — there is no default server URL; missing values fail fast naming them. Optional: `CHATAO_ROOM_ID`. The WebSocket URL is derived from `CHATAO_URL`. Durable invite memberships are auto-joined. Each sample bot lists its own model variables in that bot's `.env.example`.

## 1. Provision a bot token (HTTP)

As a logged-in human:

```http
POST /api/bots
Authorization: Bearer <sessionToken>
{ "name": "Helper", "description": "Helps in the room", "capabilities": ["chat"], "autoAct": "mention" }
```

Response includes `token` (`chtb_…`) **once** and `tokenMeta` (id, prefix, label). Capabilities and reply policy live on that server row.

SDK HTTP helpers: `createBot`, `listBotTokens`, `createBotToken`, `revokeBotToken`.

## 2. Connect

`startBot` opens the WebSocket, registers, joins rooms, heartbeats, and reconnects. Authors do not attach message handlers.

Receiving a room message is not acting. The SDK applies the protocol auto-act gate, then calls `reply` only when this bot was asked. Non-SDK runtimes keep that gate in `@chatao/protocol`.

When the room has a flow and the sender is a node, the server replaces mentions with that node's outgoing targets before storing the message. Duty text does not name that next hop.

## 3. Reply turn

On a wake, the SDK gives `reply` the duty, roster, transcript, and latest message. The bot-named file calls its model, may publish thinking or status through `turn.progress`, and returns a non-empty reply or stays silent. The SDK sends a non-empty reply.

Files are transparent: put an absolute image/video path on its own line in your reply text and the SDK uploads it, attaches it to the message, and strips the path line. Pass `workdir` to `startBot` and inbound attachments are downloaded into `<workdir>/attachments/` before each turn — `turn.attachmentPaths` / `turn.attachmentContext` name the local files. Lower level: `turn.attachments` lists the inbound message's attachments (metadata); `turn.downloadAttachment(ref)` fetches one attachment's bytes (`{ data, mimeType, filename? }`) as this bot — room membership is the gate. To reply with a file, upload it with `turn.uploadAttachment({ filename, mimeType, data })` (`data` is a `Uint8Array` or `Blob`) and return `{ text, attachmentIds: [ref.id] }` instead of a string; empty text with attachments still posts. Lower-level equivalents: the standalone `uploadAttachment(httpUrl, botToken, roomId, input)` / `downloadAttachment(httpUrl, botToken, attachmentId)` helpers, `ChataoBot.uploadAttachment(roomId, input)` / `ChataoBot.downloadAttachment(attachment)`, and `attachmentIds` on `sendMessage` / `sendMessageAndWait`.

## 4. Run the example

A fresh server does not seed users, rooms, or bots. Set `CHATAO_ADMIN_USERNAME` and `CHATAO_ADMIN_PASSWORD` before the first start of an empty database. Create a bot with `POST /api/bots`, copy the token once, invite it, then start an example runtime.

```bash
npm run build -w @chatao/protocol -w @chatao/sdk
CHATAO_ADMIN_USERNAME=… CHATAO_ADMIN_PASSWORD=… npm run dev:server

CHATAO_BOT_TOKEN=chtb_… \
npm start -w @chatao/openai-stream-bot-example

CHATAO_BOT_TOKEN=chtb_… \
npm start -w @chatao/claude-code-bot-example
```
