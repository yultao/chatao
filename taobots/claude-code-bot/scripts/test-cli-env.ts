/**
 * Claude CLI env names. Run: npm run test:cli-env -w @chatao/claude-code-bot-example
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  DEFAULT_ANTHROPIC_AUTH_TOKEN,
  DEFAULT_ANTHROPIC_BASE_URL,
  DEFAULT_ANTHROPIC_MODEL,
  applyClaudeEnvDefaults,
  buildClaudeChildEnv,
  hasStoredClaudeLogin,
  resolveClaudeBin,
  resolveClaudeModel,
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

const defaults = applyClaudeEnvDefaults(noLoginEnv);
assert.equal(defaults.ANTHROPIC_BASE_URL, DEFAULT_ANTHROPIC_BASE_URL);
assert.equal(defaults.ANTHROPIC_AUTH_TOKEN, DEFAULT_ANTHROPIC_AUTH_TOKEN);
assert.equal(defaults.ANTHROPIC_API_KEY, '');
assert.equal(defaults.ANTHROPIC_MODEL, DEFAULT_ANTHROPIC_MODEL);
assert.equal(resolveClaudeModel(noLoginEnv), DEFAULT_ANTHROPIC_MODEL);

const overridden = applyClaudeEnvDefaults({
  ...noLoginEnv,
  ANTHROPIC_BASE_URL: 'http://127.0.0.1:11435',
  ANTHROPIC_MODEL: 'llama3',
});
assert.equal(overridden.ANTHROPIC_BASE_URL, 'http://127.0.0.1:11435');
assert.equal(overridden.ANTHROPIC_MODEL, 'llama3');
assert.equal(overridden.ANTHROPIC_AUTH_TOKEN, DEFAULT_ANTHROPIC_AUTH_TOKEN);
assert.equal(overridden.ANTHROPIC_API_KEY, '');

const keyed = applyClaudeEnvDefaults({
  ...noLoginEnv,
  ANTHROPIC_API_KEY: 'sk-test',
});
assert.equal(keyed.ANTHROPIC_API_KEY, 'sk-test');
assert.equal(keyed.ANTHROPIC_BASE_URL, undefined);
assert.equal(keyed.ANTHROPIC_AUTH_TOKEN, undefined);
assert.equal(keyed.ANTHROPIC_MODEL, undefined);

const loginHome = isolatedHome();
writeStoredLogin(loginHome);
const loginEnv = { HOME: loginHome, CLAUDE_CONFIG_DIR: join(loginHome, '.claude') };
assert.equal(hasStoredClaudeLogin(loginEnv), true);

const loginChild = applyClaudeEnvDefaults(loginEnv);
assert.equal(loginChild.ANTHROPIC_BASE_URL, undefined);
assert.equal(loginChild.ANTHROPIC_AUTH_TOKEN, undefined);
assert.equal(loginChild.ANTHROPIC_API_KEY, undefined);
assert.equal(loginChild.ANTHROPIC_MODEL, undefined);
assert.equal(resolveClaudeModel(loginEnv), undefined);

const loginOverride = applyClaudeEnvDefaults({
  ...loginEnv,
  ANTHROPIC_MODEL: 'claude-opus-4',
});
assert.equal(loginOverride.ANTHROPIC_MODEL, 'claude-opus-4');
assert.equal(loginOverride.ANTHROPIC_BASE_URL, undefined);
assert.equal(loginOverride.ANTHROPIC_AUTH_TOKEN, undefined);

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
  assert.equal(child.ANTHROPIC_BASE_URL, DEFAULT_ANTHROPIC_BASE_URL);
  assert.equal(child.ANTHROPIC_AUTH_TOKEN, DEFAULT_ANTHROPIC_AUTH_TOKEN);
  assert.equal(child.ANTHROPIC_API_KEY, '');
  assert.equal(child.ANTHROPIC_MODEL, DEFAULT_ANTHROPIC_MODEL);

  process.env.HOME = loginHome;
  process.env.CLAUDE_CONFIG_DIR = join(loginHome, '.claude');
  const loginSpawn = buildClaudeChildEnv({});
  assert.equal(loginSpawn.ANTHROPIC_BASE_URL, undefined);
  assert.equal(loginSpawn.ANTHROPIC_AUTH_TOKEN, undefined);
  assert.equal(loginSpawn.ANTHROPIC_API_KEY, undefined);
  assert.equal(loginSpawn.ANTHROPIC_MODEL, undefined);
} finally {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

const defaultLog = startupLogLine('Claude Sample', noLoginEnv);
assert.equal(
  defaultLog,
  '[claude-code-bot] name="Claude Sample" type=model runtime="Claude Code" baseUrl="http://127.0.0.1:11434" model="qwen3" credential=ANTHROPIC_AUTH_TOKEN set',
);
assert.equal(defaultLog.includes(DEFAULT_ANTHROPIC_AUTH_TOKEN), false);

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

const tokenLog = startupLogLine('Claude Sample', {
  ...noLoginEnv,
  ANTHROPIC_AUTH_TOKEN: 'secret-token-must-not-appear',
  ANTHROPIC_BASE_URL: 'https://gateway.example',
  ANTHROPIC_MODEL: 'company-claude',
});
assert.equal(
  tokenLog,
  '[claude-code-bot] name="Claude Sample" type=model runtime="Claude Code" baseUrl="https://gateway.example" model="company-claude" credential=ANTHROPIC_AUTH_TOKEN set',
);
assert.equal(tokenLog.includes('secret-token-must-not-appear'), false);

const loginLog = startupLogLine('Claude Sample', loginEnv);
assert.equal(
  loginLog,
  '[claude-code-bot] name="Claude Sample" type=model runtime="Claude Code" baseUrl="unset" model="unset" credential=unset storedLogin=used',
);
assert.equal(loginLog.includes('stored-login'), false);

console.log('ok');
