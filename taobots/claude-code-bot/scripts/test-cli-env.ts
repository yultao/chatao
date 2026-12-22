/**
 * Claude CLI env names. Run: npm run test:cli-env -w @chatao/claude-code-bot-example
 */
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { resolveClaudeBin, resolveClaudeWorkdir } from '../src/cli.js';

assert.equal(resolveClaudeBin({}), 'claude');
assert.equal(resolveClaudeBin({ CLAUDE_BIN: ' /opt/claude ' }), '/opt/claude');
assert.equal(
  resolveClaudeBin({ CLAUDE_CODE_BIN: '/ignored/claude' }),
  'claude',
);

assert.equal(resolveClaudeWorkdir({}), process.cwd());
assert.equal(
  resolveClaudeWorkdir({ CLAUDE_WORKDIR: ' /tmp/taobot_claude ' }),
  resolve('/tmp/taobot_claude'),
);
assert.equal(
  resolveClaudeWorkdir({ CHATAO_WORKDIR: '/ignored/chatao' }),
  process.cwd(),
);

console.log('ok');
