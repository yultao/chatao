/**
 * OpenAI explicit config vs mock selection. No defaults: missing
 * OPENAI_* values fail fast naming them.
 * Run: npm run test:openai-config -w @chatao/openai-stream-bot-example
 */
import assert from 'node:assert/strict';
import { createOpenAiStreamer, resolveOpenAiConfig } from '../src/stream.js';
import { startupLogLine } from '../src/openai.js';

const localOllama = {
  OPENAI_BASE_URL: 'http://127.0.0.1:11434/v1',
  OPENAI_MODEL: 'qwen3',
  OPENAI_API_KEY: 'ollama',
};

// Nothing set: error naming all three required variables.
assert.throws(
  () => resolveOpenAiConfig({}),
  (err: Error) =>
    err.message.includes('OPENAI_BASE_URL') &&
    err.message.includes('OPENAI_MODEL') &&
    err.message.includes('OPENAI_API_KEY'),
);

// Partially set: error naming only what is missing.
assert.throws(
  () => resolveOpenAiConfig({ OPENAI_BASE_URL: localOllama.OPENAI_BASE_URL }),
  (err: Error) =>
    err.message.includes('OPENAI_MODEL') &&
    err.message.includes('OPENAI_API_KEY') &&
    !err.message.includes('OPENAI_BASE_URL,'),
);

// Explicit local Ollama config is live, exactly as set.
assert.deepEqual(resolveOpenAiConfig(localOllama), {
  apiKey: 'ollama',
  baseURL: 'http://127.0.0.1:11434/v1',
  model: 'qwen3',
  forceMock: false,
});
{
  const live = createOpenAiStreamer(localOllama);
  assert.equal(live.mode, 'live');
  assert.equal(live.model, 'qwen3');
}

// Mock needs no OPENAI_* values.
{
  const mock = createOpenAiStreamer({ OPENAI_MOCK: '1' });
  assert.equal(mock.mode, 'mock');
  assert.equal(mock.model, 'mock');
}
{
  const mock = createOpenAiStreamer({
    OPENAI_MOCK: 'true',
    OPENAI_BASE_URL: 'https://api.example.com/v1',
  });
  assert.equal(mock.mode, 'mock');
}

// Company endpoint with explicit key and model.
{
  const live = createOpenAiStreamer({
    OPENAI_API_KEY: 'sk-test',
    OPENAI_BASE_URL: 'https://api.example.com/v1',
    OPENAI_MODEL: 'company-model',
  });
  assert.equal(live.mode, 'live');
  assert.equal(live.model, 'company-model');
}

assert.equal(
  startupLogLine('OpenAI Sample', localOllama),
  '[openai-stream-bot] name="OpenAI Sample" type=model runtime="OpenAI-compatible" baseUrl="http://127.0.0.1:11434/v1" model="qwen3" credential=OPENAI_API_KEY set',
);

{
  const line = startupLogLine('OpenAI Sample', {
    OPENAI_API_KEY: 'sk-secret-must-not-appear',
    OPENAI_BASE_URL: 'https://api.example.com/v1',
    OPENAI_MODEL: 'company-model',
  });
  assert.equal(
    line,
    '[openai-stream-bot] name="OpenAI Sample" type=model runtime="OpenAI-compatible" baseUrl="https://api.example.com/v1" model="company-model" credential=OPENAI_API_KEY set',
  );
  assert.equal(line.includes('sk-secret-must-not-appear'), false);
}

assert.equal(
  startupLogLine('OpenAI Sample', { OPENAI_MOCK: '1' }),
  '[openai-stream-bot] name="OpenAI Sample" type=model runtime="OpenAI-compatible" baseUrl="mock" model="mock" credential=OPENAI_API_KEY unset',
);

console.log('ok');
