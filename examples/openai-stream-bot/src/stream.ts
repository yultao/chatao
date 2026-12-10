/**
 * OpenAI (or compatible) chat completions stream + offline mock.
 *
 * Env (never invent secret values):
 *   OPENAI_API_KEY   — required for live calls
 *   OPENAI_BASE_URL  — optional OpenAI-compatible base URL
 *   OPENAI_MODEL     — optional (default gpt-4o-mini)
 *   OPENAI_MOCK=1    — force mock stream even when a key is present
 */
import OpenAI from 'openai';

export type StreamDelta = {
  /** Incremental token/text chunk (may be empty on control frames). */
  delta: string;
  /** Full text accumulated so far. */
  text: string;
  done: boolean;
};

export type CompletionStreamer = (input: {
  userText: string;
  systemPrompt?: string;
}) => AsyncIterable<StreamDelta>;

export function resolveOpenAiConfig(env: NodeJS.ProcessEnv = process.env): {
  apiKey?: string;
  baseURL?: string;
  model: string;
  forceMock: boolean;
} {
  const apiKey = env.OPENAI_API_KEY?.trim() || undefined;
  const baseURL = env.OPENAI_BASE_URL?.trim() || undefined;
  const model = env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
  const forceMock = env.OPENAI_MOCK === '1' || env.OPENAI_MOCK === 'true';
  return {
    ...(apiKey ? { apiKey } : {}),
    ...(baseURL ? { baseURL } : {}),
    model,
    forceMock,
  };
}

/** Word-ish mock stream for smoke / offline demos. */
export async function* mockCompletionStream(input: {
  userText: string;
}): AsyncIterable<StreamDelta> {
  const reply = `Mock stream reply to: ${input.userText.trim().slice(0, 120) || '(empty)'}`;
  const parts = reply.match(/\S+\s*/g) ?? [reply];
  let text = '';
  for (const part of parts) {
    text += part;
    yield { delta: part, text, done: false };
    await new Promise((r) => setTimeout(r, 25));
  }
  yield { delta: '', text, done: true };
}

export function createOpenAiStreamer(
  env: NodeJS.ProcessEnv = process.env,
): { stream: CompletionStreamer; mode: 'live' | 'mock'; model: string } {
  const cfg = resolveOpenAiConfig(env);
  if (cfg.forceMock || !cfg.apiKey) {
    return {
      mode: 'mock',
      model: 'mock',
      stream: async function* ({ userText }) {
        yield* mockCompletionStream({ userText });
      },
    };
  }

  const client = new OpenAI({
    apiKey: cfg.apiKey,
    ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}),
  });
  const model = cfg.model;

  return {
    mode: 'live',
    model,
    stream: async function* ({ userText, systemPrompt }) {
      const stream = await client.chat.completions.create({
        model,
        stream: true,
        messages: [
          {
            role: 'system',
            content:
              systemPrompt ??
              'You are a helpful bot in a multi-agent chatroom (Chatao). Reply briefly in plain text for a public room message.',
          },
          { role: 'user', content: userText },
        ],
      });

      let text = '';
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta?.content ?? '';
        if (delta) {
          text += delta;
          yield { delta, text, done: false };
        }
      }
      yield { delta: '', text, done: true };
    },
  };
}
