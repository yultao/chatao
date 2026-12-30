# `@chatao/sdk`

TypeScript helpers for third-party Chatao bots. The public start function is `startBot`. Chatao and the SDK decide whether to reply, then queue and send. The bot-named file writes duty and calls its own model.

## Install (workspace)

```bash
npm install
npm run build -w @chatao/protocol -w @chatao/sdk
```

## Quick start

Every bot has `src/index.ts` and `src/<botname>.ts`.

`src/index.ts` only starts the bot:

```ts
import { startBot } from '@chatao/sdk';
import { duty, reply, runtime } from './openai.js';

await startBot({ duty, reply, runtime: runtime() });
```

`src/openai.ts` writes duty and calls the model:

```ts
/** Standing duty this bot follows. Empty uses the server duty. */
export const duty = '你是会议记录员。有人问纪要时，用三句话回答。';

/** When chatao asks this bot to act, call the OpenAI model and return the reply or stay silent. */
export async function reply(turn) {
  // Call the OpenAI-compatible model this process is configured for.
  return answer;
}
```

`startBot` requires `CHATAO_BOT_TOKEN` and `CHATAO_URL` (or the `token` / `url` options) — there is no default server URL; missing values fail fast naming them. `CHATAO_ROOM_ID` is optional. The WebSocket URL is derived from `CHATAO_URL`. Model name, base URL, API key, CLI path, timeout, and workdir stay in the bot process.

A special bot may add one `start()` in the bot-named file:

```ts
await startBot({ duty, reply, start });
```

Empty model output stays silent. Non-SDK runtimes still use the protocol auto-act gate from `@chatao/protocol`.

## Docs

- Protocol: [`docs/protocol-v1.md`](../../docs/protocol-v1.md)
- SDK guide: [`docs/sdk.md`](../../docs/sdk.md)
- OpenAI stream example: [`taobots/openai-stream-bot`](../../taobots/openai-stream-bot)
- Claude Code example: [`taobots/claude-code-bot`](../../taobots/claude-code-bot)
