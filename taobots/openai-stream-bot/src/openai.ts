/**
 * OpenAI bot duty and model path.
 *
 * Standing duty is the server bots-row description. This file returns that
 * duty for the SDK model turn. Model, base URL, and API key stay in OPENAI_*.
 */
import type { BotModel, BotTurn } from '@chatao/sdk';
import { createOpenAiStreamer, resolveOpenAiConfig } from './stream.js';

const STATUS_MIN_INTERVAL_MS = 80;
const STATUS_MIN_CHARS = 12;

function streamer() {
  return createOpenAiStreamer();
}

function runtimeIdentity() {
  const { mode, model } = streamer();
  const openAiCfg = resolveOpenAiConfig();
  const provider =
    mode === 'mock' ? 'mock' : openAiCfg.usingOllamaDefault ? 'ollama' : 'openai';
  return {
    implementation: 'openai',
    model,
    provider,
    params: { mode },
  };
}

/** Use the server standing duty. The SDK calls the OpenAI model and sends the reply. */
export function duty(turn: BotTurn): string {
  return turn.duty;
}

export const model: BotModel = {
  get runtime() {
    return runtimeIdentity();
  },
  async complete(input) {
    const { stream: completionStream, mode, model: modelName } = streamer();
    input.progress({
      kind: 'thinking',
      text: mode === 'mock' ? 'Mock streaming…' : `Streaming (${modelName})…`,
      data: { stream: true, mode, model: modelName },
    });

    let finalText = '';
    let lastPublishAt = 0;
    let lastPublishedLen = 0;
    const systemPrompt = `${input.system}\n\n${input.transcript}`;

    for await (const chunk of completionStream({
      userText: input.user,
      systemPrompt,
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
      input.progress({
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
  },
};
