import assert from 'node:assert/strict';
import { runtimeParamCopy } from '../src/chat/runtimeParamCopy.ts';
import { botAutoActCopy } from '../src/chat/autoActCopy.ts';

assert.equal(runtimeParamCopy('mode', 'live'), 'mode: live — real model calls');
assert.equal(
  runtimeParamCopy('mode', 'mock'),
  'mode: mock — canned replies, no model calls',
);
assert.equal(
  runtimeParamCopy('stream', true),
  'stream: true — reply streams in as generated',
);
assert.equal(runtimeParamCopy('timeoutMs', 120000), 'timeoutMs: 120000 — turn timeout 120s');
assert.equal(runtimeParamCopy('custom', 'x'), 'custom: x');

// Auto-act chip shows the label only; label and value must not both render
// (that was the "Always always" duplicate). Guard the copy contract here:
// label is the capitalized form of value, so showing both is redundant.
for (const value of ['always', 'mention'] as const) {
  const copy = botAutoActCopy(value);
  assert.equal(copy.label.toLowerCase(), copy.value);
}

console.log('runtime-param-copy ok');
