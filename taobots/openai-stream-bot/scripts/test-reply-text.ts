/**
 * Trailing [SILENT] strip: a model appending the token to a real reply
 * never shows it; exact-[SILENT] silence is the caller's check.
 * Run: npm run test:reply-text -w @chatao/openai-stream-bot-example
 */
import assert from 'node:assert/strict';
import { stripTrailingSilentToken } from '../src/reply-text.ts';

assert.equal(stripTrailingSilentToken('Fixed sentence.\n\nReason. [SILENT]'), 'Fixed sentence.\n\nReason.');
assert.equal(stripTrailingSilentToken('Answer\n[SILENT]'), 'Answer');
assert.equal(stripTrailingSilentToken('Answer [silent]'), 'Answer');
assert.equal(stripTrailingSilentToken('Answer [SILENT] [SILENT]'), 'Answer');
assert.equal(stripTrailingSilentToken('Answer [SILENT]  \n'), 'Answer');
// Mid-text token is content, not a trailing tic.
assert.equal(
  stripTrailingSilentToken('The token [SILENT] means stay quiet.'),
  'The token [SILENT] means stay quiet.',
);
// No token: unchanged.
assert.equal(stripTrailingSilentToken('Plain answer.'), 'Plain answer.');
// Exact token strips to empty (caller suppresses before this point).
assert.equal(stripTrailingSilentToken('[SILENT]'), '');

console.log('reply text ok');
