import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sanitizeBotRuntimeIdentity } from './runtime.js';

test('sanitizeBotRuntimeIdentity keeps safe fields', () => {
  const out = sanitizeBotRuntimeIdentity({
    implementation: 'openai-bot',
    model: 'qwen3',
    baseUrl: 'http://127.0.0.1:11434/v1',
    provider: 'ollama',
    params: { mode: 'live', stream: true, timeoutMs: 120000 },
  });
  assert.deepEqual(out, {
    implementation: 'openai-bot',
    model: 'qwen3',
    baseUrl: 'http://127.0.0.1:11434/v1',
    provider: 'ollama',
    params: { mode: 'live', stream: true, timeoutMs: 120000 },
  });
});

test('sanitizeBotRuntimeIdentity keeps Claude Ollama base URL', () => {
  const out = sanitizeBotRuntimeIdentity({
    implementation: 'claude-bot',
    baseUrl: 'http://127.0.0.1:11434',
    model: 'qwen3',
  });
  assert.deepEqual(out, {
    implementation: 'claude-bot',
    baseUrl: 'http://127.0.0.1:11434',
    model: 'qwen3',
  });
});

test('sanitizeBotRuntimeIdentity drops unsafe base URLs', () => {
  assert.deepEqual(
    sanitizeBotRuntimeIdentity({
      implementation: 'openai-bot',
      baseUrl: 'http://user:secret@127.0.0.1:11434/v1',
    }),
    { implementation: 'openai-bot' },
  );
  assert.deepEqual(
    sanitizeBotRuntimeIdentity({
      implementation: 'openai-bot',
      baseUrl: '/v1',
    }),
    { implementation: 'openai-bot' },
  );
});

test('sanitizeBotRuntimeIdentity strips secrets and paths', () => {
  const out = sanitizeBotRuntimeIdentity({
    implementation: 'claude-code',
    model: 'qwen3',
    provider: 'ollama',
    params: {
      apiKey: 'sk-secret',
      workdir: '/home/user/proj',
      bin: '/usr/bin/claude',
      mode: 'live',
      path: '/tmp/x',
    },
  });
  assert.deepEqual(out, {
    implementation: 'claude-code',
    model: 'qwen3',
    provider: 'ollama',
    params: { mode: 'live' },
  });
});

test('sanitizeBotRuntimeIdentity rejects path-like model values', () => {
  const out = sanitizeBotRuntimeIdentity({
    implementation: 'cursor-agent',
    model: '/models/foo',
  });
  assert.deepEqual(out, { implementation: 'cursor-agent' });
});

test('sanitizeBotRuntimeIdentity requires implementation', () => {
  assert.equal(sanitizeBotRuntimeIdentity({ model: 'x' }), undefined);
  assert.equal(sanitizeBotRuntimeIdentity(null), undefined);
});
