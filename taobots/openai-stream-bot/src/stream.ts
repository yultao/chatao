/**
 * OpenAI-compatible chat completions stream + offline mock.
 *
 * Env (all required for a live stream; there are no defaults):
 *   OPENAI_BASE_URL  — OpenAI-compatible API base URL
 *   OPENAI_API_KEY   — API key for that base URL (local Ollama: set
 *                      the placeholder your server accepts, e.g. ollama)
 *   OPENAI_MODEL     — model name
 *   OPENAI_MOCK=1    — force mock stream (offline; tests set this internally)
 *
 * Missing values fail fast naming the variable. Nothing is guessed:
 * no default endpoint, no default model, no placeholder key.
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
  model?: string;
  forceMock: boolean;
} {
  const forceMock = env.OPENAI_MOCK === '1' || env.OPENAI_MOCK === 'true';
  const baseURL = env.OPENAI_BASE_URL?.trim() || undefined;
  const model = env.OPENAI_MODEL?.trim() || undefined;
  const apiKey = env.OPENAI_API_KEY?.trim() || undefined;

  if (!forceMock) {
    const missing: string[] = [];
    if (!baseURL) missing.push('OPENAI_BASE_URL');
    if (!model) missing.push('OPENAI_MODEL');
    if (!apiKey) missing.push('OPENAI_API_KEY');
    if (missing.length > 0) {
      throw new Error(
        `missing required configuration: ${missing.join(', ')}. ` +
          'Set them in the environment (launch script / .env), or set ' +
          'OPENAI_MOCK=1 for the offline mock stream. There are no defaults.',
      );
    }
  }

  return {
    ...(apiKey ? { apiKey } : {}),
    ...(baseURL ? { baseURL } : {}),
    ...(model ? { model } : {}),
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
  if (cfg.forceMock) {
    return {
      mode: 'mock',
      model: 'mock',
      stream: async function* ({ userText }) {
        yield* mockCompletionStream({ userText });
      },
    };
  }

  const client = new OpenAI({
    apiKey: cfg.apiKey!,
    baseURL: cfg.baseURL!,
  });
  const model = cfg.model!;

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
