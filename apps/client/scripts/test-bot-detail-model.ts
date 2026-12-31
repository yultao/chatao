/**
 * Bot detail shows the database Model and never prints `default`.
 * Runtime shows type, base URL, and the configured database Model.
 * Run: npx tsx apps/client/scripts/test-bot-detail-model.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/chat/BotDetail.tsx'),
  'utf8',
);

assert.match(src, /label="Model"/, 'Model field is present');
assert.match(src, /value=\{model\}/, 'Model field binds bots.model');
assert.doesNotMatch(src, /placeholder="default"/, 'empty Model stays empty');
assert.doesNotMatch(src, /Empty = default/, 'helper text does not say default');
assert.doesNotMatch(src, /reported model/, 'Runtime does not label a second reported model');
assert.match(src, /Type: \{runtime\.implementation\}/, 'Runtime shows bot type');
assert.match(src, /Base URL: \{runtime\.baseUrl \?\? ''\}/, 'Runtime shows base URL');
assert.match(src, /Model: \{bot\.model \?\? ''\}/, 'Runtime shows the database Model');
assert.doesNotMatch(src, /runtime\.model/, 'Runtime does not show a second reported model');
assert.doesNotMatch(src, /provider ·/, 'Runtime does not show a provider chip');
assert.doesNotMatch(
  src,
  /label=\{runtime\.implementation\}/,
  'Runtime does not show a bare implementation chip',
);
assert.doesNotMatch(
  src,
  /['"`]default['"`]/,
  'bot detail does not print the word default',
);

console.log('test-bot-detail-model: ok');
