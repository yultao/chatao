/**
 * Claude CLI env names. No ANTHROPIC_* defaults are filled in:
 * a live run needs a stored login or an explicit env credential.
 * Run: npm run test:cli-env -w @chatao/claude-code-bot-example
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  buildClaudeChildEnv,
  hasStoredClaudeLogin,
  requireClaudeCredential,
  resolveClaudeBin,
  resolveClaudeModel,
  resolveClaudeTimeoutMs,
  resolveClaudeWorkdir,
} from '../src/cli.js';
import { startupLogLine } from '../src/claude.js';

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

assert.equal(resolveClaudeTimeoutMs({}), 600_000);
assert.equal(resolveClaudeTimeoutMs({ CLAUDE_TIMEOUT_MS: '5000' }), 5000);
assert.throws(
  () => resolveClaudeTimeoutMs({ CLAUDE_TIMEOUT_MS: 'soon' }),
  /CLAUDE_TIMEOUT_MS/,
);

function isolatedHome(): string {
  return mkdtempSync(join(tmpdir(), 'claude-env-'));
}

function writeStoredLogin(home: string): void {
  const configDir = join(home, '.claude');
  mkdirSync(configDir, { recursive: true });
  writeFileSync(
    join(configDir, '.credentials.json'),
    JSON.stringify({ claudeAiOauth: { accessToken: 'stored-login' } }),
  );
}

const noLoginHome = isolatedHome();
const noLoginEnv = { HOME: noLoginHome, CLAUDE_CONFIG_DIR: join(noLoginHome, '.claude') };

assert.equal(hasStoredClaudeLogin(noLoginEnv), false);

// No login, no credential: fail fast naming what to set. Nothing filled in.
assert.throws(() => requireClaudeCredential(noLoginEnv), /ANTHROPIC_API_KEY/);
assert.throws(() => requireClaudeCredential(noLoginEnv), /ANTHROPIC_BASE_URL/);
assert.equal(resolveClaudeModel(noLoginEnv), undefined);

// Explicit env credential (e.g. local Ollama) passes, values untouched.
const ollamaEnv = {
  ...noLoginEnv,
  ANTHROPIC_BASE_URL: 'http://127.0.0.1:11434',
  ANTHROPIC_AUTH_TOKEN: 'ollama',
  ANTHROPIC_MODEL: 'qwen3',
};
requireClaudeCredential(ollamaEnv);
assert.equal(resolveClaudeModel(ollamaEnv), 'qwen3');

const keyedEnv = { ...noLoginEnv, ANTHROPIC_API_KEY: 'sk-test' };
requireClaudeCredential(keyedEnv);
assert.equal(resolveClaudeModel(keyedEnv), undefined);

// Stored login passes with no ANTHROPIC_* at all.
const loginHome = isolatedHome();
writeStoredLogin(loginHome);
const loginEnv = { HOME: loginHome, CLAUDE_CONFIG_DIR: join(loginHome, '.claude') };
assert.equal(hasStoredClaudeLogin(loginEnv), true);
requireClaudeCredential(loginEnv);
assert.equal(resolveClaudeModel(loginEnv), undefined);
assert.equal(
  resolveClaudeModel({ ...loginEnv, ANTHROPIC_MODEL: 'claude-opus-4' }),
  'claude-opus-4',
);

// Child env is exactly the inherited env: nothing added or defaulted.
const saved = {
  ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL,
  ANTHROPIC_AUTH_TOKEN: process.env.ANTHROPIC_AUTH_TOKEN,
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
  ANTHROPIC_MODEL: process.env.ANTHROPIC_MODEL,
  CLAUDE_CODE_OAUTH_TOKEN: process.env.CLAUDE_CODE_OAUTH_TOKEN,
  HOME: process.env.HOME,
  CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR,
};
try {
  delete process.env.ANTHROPIC_BASE_URL;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_MODEL;
  delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
  process.env.HOME = noLoginHome;
  process.env.CLAUDE_CONFIG_DIR = join(noLoginHome, '.claude');
  const child = buildClaudeChildEnv({});
  assert.equal(child.ANTHROPIC_BASE_URL, undefined);
  assert.equal(child.ANTHROPIC_AUTH_TOKEN, undefined);
  assert.equal(child.ANTHROPIC_API_KEY, undefined);
  assert.equal(child.ANTHROPIC_MODEL, undefined);

  const explicit = buildClaudeChildEnv({
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:11434',
    ANTHROPIC_MODEL: 'qwen3',
  });
  assert.equal(explicit.ANTHROPIC_BASE_URL, 'http://127.0.0.1:11434');
  assert.equal(explicit.ANTHROPIC_MODEL, 'qwen3');
} finally {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

const ollamaLog = startupLogLine('Claude Sample', ollamaEnv);
assert.equal(
  ollamaLog,
  '[claude-code-bot] name="Claude Sample" type=model runtime="Claude Code" baseUrl="http://127.0.0.1:11434" model="qwen3" credential=ANTHROPIC_AUTH_TOKEN set',
);

const keyedLog = startupLogLine('Claude Sample', {
  ...noLoginEnv,
  ANTHROPIC_API_KEY: 'sk-secret-must-not-appear',
  ANTHROPIC_BASE_URL: 'https://api.anthropic.com',
  ANTHROPIC_MODEL: 'claude-opus-4',
});
assert.equal(
  keyedLog,
  '[claude-code-bot] name="Claude Sample" type=model runtime="Claude Code" baseUrl="https://api.anthropic.com" model="claude-opus-4" credential=ANTHROPIC_API_KEY set',
);
assert.equal(keyedLog.includes('sk-secret-must-not-appear'), false);

const loginLog = startupLogLine('Claude Sample', loginEnv);
assert.equal(
  loginLog,
  '[claude-code-bot] name="Claude Sample" type=model runtime="Claude Code" baseUrl="unset" model="unset" credential=unset storedLogin=used',
);
assert.equal(loginLog.includes('stored-login'), false);

console.log('ok');
