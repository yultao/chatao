/**
 * OpenAI mock vs live selection. Run: npm run test:openai-config -w @chatao/openai-stream-bot-example
 */
import assert from 'node:assert/strict';
import {
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODEL,
  createOpenAiStreamer,
  resolveOpenAiConfig,
} from '../src/stream.js';

assert.deepEqual(resolveOpenAiConfig({}), {
  baseURL: DEFAULT_OPENAI_BASE_URL,
  model: DEFAULT_OPENAI_MODEL,
  forceMock: false,
});

{
  const live = createOpenAiStreamer({});
  assert.equal(live.mode, 'live');
  assert.equal(live.model, DEFAULT_OPENAI_MODEL);
}

{
  const live = createOpenAiStreamer({
    OPENAI_BASE_URL: ` ${DEFAULT_OPENAI_BASE_URL}/ `,
  });
  assert.equal(live.mode, 'live');
  assert.equal(live.model, DEFAULT_OPENAI_MODEL);
}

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

{
  const live = createOpenAiStreamer({
    OPENAI_API_KEY: 'sk-test',
    OPENAI_BASE_URL: 'https://api.example.com/v1',
    OPENAI_MODEL: 'company-model',
  });
  assert.equal(live.mode, 'live');
  assert.equal(live.model, 'company-model');
}

assert.throws(
  () =>
    createOpenAiStreamer({
      OPENAI_BASE_URL: 'https://api.example.com/v1',
    }),
  /OPENAI_API_KEY is required/,
);

assert.throws(
  () =>
    createOpenAiStreamer({
      OPENAI_BASE_URL: 'http://localhost:11434/v1',
    }),
  /OPENAI_API_KEY is required/,
);

console.log('ok');
