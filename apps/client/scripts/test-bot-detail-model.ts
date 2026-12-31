/**
 * Bot detail shows the database Model once and never prints `default`.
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
assert.doesNotMatch(src, /reported model/, 'Runtime does not show a second model');
assert.doesNotMatch(
  src,
  /runtime\.model/,
  'Runtime section does not read runtime.model',
);
assert.doesNotMatch(
  src,
  /['"`]default['"`]/,
  'bot detail does not print the word default',
);

console.log('test-bot-detail-model: ok');
