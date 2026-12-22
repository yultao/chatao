# `@chatao/sdk`

TypeScript helpers for third-party Chatao bots. The public start function is `startBot`. Chatao and the SDK decide whether to reply, then queue, call the configured model, and send. The bot writes duty.

## Install (workspace)

```bash
npm install
npm run build -w @chatao/protocol -w @chatao/sdk
```

## Quick start

Every bot has `src/index.ts` and `src/<botname>.ts`.

`src/index.ts` only starts the bot:

```ts
/** Process entry: read env, connect the bot, and start. Duty lives in openai.ts. */
import { startBot } from '@chatao/sdk';
import { duty, model } from './openai.js';

await startBot({ duty, model });
```

`src/openai.ts` writes duty:

```ts
/** Use the server standing duty. The SDK calls the configured model and sends the reply. */
export function duty(turn) {
  return turn.duty;
}
```

`startBot` reads `CHATAO_BOT_TOKEN`, and optionally `CHATAO_WS_URL`, `CHATAO_URL`, and `CHATAO_ROOM_ID`. Role, duty, capabilities, and reply policy stay on the chatao server. Model, timeout, tools, workdir, API key, and CLI path stay in the bot process.

A special bot may add one extra behavior in the bot-named file:

```ts
export const behavior = {
  /** Watch the bot's folder and post when a batch is ready. */
  async start(ctx) { /* … */ ctx.post('ready'); },
  stop() { /* … */ },
};
```

Empty model output stays silent. Non-SDK runtimes still use `shouldAutoAct` from `@chatao/protocol`.

## Docs

- Protocol: [`docs/protocol-v1.md`](../../docs/protocol-v1.md)
- SDK guide: [`docs/sdk.md`](../../docs/sdk.md)
- OpenAI stream example: [`taobots/openai-stream-bot`](../../taobots/openai-stream-bot)
- Claude Code example: [`taobots/claude-code-bot`](../../taobots/claude-code-bot)
