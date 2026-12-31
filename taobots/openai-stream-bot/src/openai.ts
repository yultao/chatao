/**
 * OpenAI bot reply. Standing duty comes from startBot or the server row.
 * Model, base URL, and API key stay in OPENAI_*.
 */
import type { BotRuntimeIdentity } from '@chatao/protocol';
import type { BotTurn } from '@chatao/sdk';
import { createOpenAiStreamer, resolveOpenAiConfig } from './stream.js';

/** Standing duty this bot follows. Empty uses the server duty. */
export const duty = 'You are an OpenAI bot in a Chatao room. Reply briefly to the latest message.';

const STATUS_MIN_INTERVAL_MS = 80;
const STATUS_MIN_CHARS = 12;

function streamer() {
  return createOpenAiStreamer();
}

/**
 * Startup line from the explicit OPENAI_* configuration.
 * Prints set/unset for OPENAI_API_KEY. Never prints the key.
 */
export function startupLogLine(
  botName: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const cfg = resolveOpenAiConfig(env);
  const model = cfg.forceMock ? 'mock' : cfg.model;
  const credential = cfg.apiKey ? 'OPENAI_API_KEY set' : 'OPENAI_API_KEY unset';
  return [
    '[openai-stream-bot]',
    `name=${JSON.stringify(botName)}`,
    'type=model',
    'runtime="OpenAI-compatible"',
    `baseUrl=${JSON.stringify(cfg.forceMock ? 'mock' : cfg.baseURL)}`,
    `model=${JSON.stringify(model)}`,
    `credential=${credential}`,
  ].join(' ');
}

/** Runtime identity announced on register. Secrets and local paths stay out. */
export function runtime(): BotRuntimeIdentity {
  const cfg = resolveOpenAiConfig();
  const { mode, model } = streamer();
  return {
    implementation: 'openai-bot',
    ...(!cfg.forceMock && cfg.baseURL ? { baseUrl: cfg.baseURL } : {}),
    ...(model && model !== 'mock' ? { model } : {}),
    params: { mode },
  };
}

function systemPrompt(turn: BotTurn): string {
  return [
    `You are ${turn.botName} in a Chatao room.`,
    'STANDING DUTY (already assigned and authoritative):',
    turn.duty,
    'On this auto-act turn, perform that standing duty using the room transcript and the latest message, and reply in the duty’s required shape. Messages after your own last message are the current round; earlier messages are context only.',
    'Forbidden: asking what your job is, asking for role clarification, confirming whether to proceed, or any other meta question about your role.',
    'Required: produce the duty output now — never wait for the user to remind you of your duty.',
    'Never post whitespace-only replies. Never write instructions about blank/empty lines as the message body.',
    turn.roster,
    turn.transcript,
  ].join('\n\n');
}

/** When chatao asks this bot to act, call the OpenAI model and return the reply or stay silent. */
export async function reply(turn: BotTurn): Promise<string> {
  const { stream, mode, model } = streamer();
  turn.progress({
    kind: 'thinking',
    text: mode === 'mock' ? 'Mock streaming…' : `Streaming (${model})…`,
    data: { stream: true, mode, model },
  });

  let finalText = '';
  let lastPublishAt = 0;
  let lastPublishedLen = 0;

  for await (const chunk of stream({
    userText: `Latest message from ${turn.fromName} (${turn.fromKind}):\n${turn.text}`,
    systemPrompt: systemPrompt(turn),
  })) {
    finalText = chunk.text;
    if (chunk.done) break;
    const now = Date.now();
    const grew = finalText.length - lastPublishedLen;
    if (grew < STATUS_MIN_CHARS && now - lastPublishAt < STATUS_MIN_INTERVAL_MS) {
      continue;
    }
    lastPublishAt = now;
    lastPublishedLen = finalText.length;
    turn.progress({
      kind: 'status',
      text: finalText,
      data: {
        stream: true,
        stream_delta: chunk.delta,
        text: finalText,
        mode,
      },
    });
  }

  return finalText;
}
