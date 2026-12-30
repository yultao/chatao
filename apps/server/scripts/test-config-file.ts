/**
 * ~/.chatao/config.json resolution test: env > config, no defaults.
 * Missing values are a startup error naming what is missing.
 * Run: npm run test:config-file -w @chatao/server
 */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { resolveMachineConfig } from '../src/config-file.js';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-config-'));
const homeDir = path.join(dir, 'home');

function writeConfig(name: string, content: string): string {
  const file = path.join(dir, name);
  writeFileSync(file, content);
  return file;
}

const fullEnv = {
  CHATAO_EXPORT_DIR: '/env/exports',
  CHATAO_DB: '/env/chatao.sqlite',
  PORT: '8787',
  HOST: '127.0.0.1',
};

// Missing file + missing env -> error naming every missing value.
{
  assert.throws(
    () =>
      resolveMachineConfig({
        env: { CHATAO_CONFIG: path.join(dir, 'nope.json') },
        homeDir,
      }),
    (err: Error) =>
      err.message.includes('CHATAO_EXPORT_DIR') &&
      err.message.includes('CHATAO_DB') &&
      err.message.includes('PORT') &&
      err.message.includes('HOST'),
  );
}

// Partial env -> error naming only what is still missing.
{
  assert.throws(
    () =>
      resolveMachineConfig({
        env: { CHATAO_CONFIG: path.join(dir, 'nope.json'), PORT: '8787', HOST: '127.0.0.1' },
        homeDir,
      }),
    (err: Error) =>
      err.message.includes('CHATAO_EXPORT_DIR') &&
      err.message.includes('CHATAO_DB') &&
      !err.message.includes('PORT ('),
  );
}

// Env alone is complete configuration.
{
  const cfg = resolveMachineConfig({
    env: { CHATAO_CONFIG: path.join(dir, 'nope.json'), ...fullEnv },
    homeDir,
  });
  assert.equal(cfg.exportDir, '/env/exports');
  assert.equal(cfg.dbPath, '/env/chatao.sqlite');
  assert.equal(cfg.port, 8787);
  assert.equal(cfg.host, '127.0.0.1');
}

// Config file alone is complete; tilde expands against home.
{
  const file = writeConfig(
    'config.json',
    JSON.stringify({
      exportDir: '~/Documents/exports',
      dbPath: '~/.chatao/server/chatao.sqlite',
      port: 9999,
      host: '127.0.0.1',
    }),
  );
  const cfg = resolveMachineConfig({ env: { CHATAO_CONFIG: file }, homeDir });
  assert.equal(cfg.exportDir, path.join(homeDir, 'Documents', 'exports'));
  assert.equal(cfg.dbPath, path.join(homeDir, '.chatao', 'server', 'chatao.sqlite'));
  assert.equal(cfg.port, 9999);
  assert.equal(cfg.host, '127.0.0.1');
  assert.equal(cfg.configFile, file);
}

// Env beats config file.
{
  const file = writeConfig(
    'config2.json',
    JSON.stringify({
      exportDir: '/from/config',
      dbPath: '/from/config.sqlite',
      port: 9999,
      host: '0.0.0.0',
    }),
  );
  const cfg = resolveMachineConfig({
    env: { CHATAO_CONFIG: file, CHATAO_EXPORT_DIR: '/from/env', PORT: '7777' },
    homeDir,
  });
  assert.equal(cfg.exportDir, '/from/env');
  assert.equal(cfg.port, 7777);
  assert.equal(cfg.dbPath, '/from/config.sqlite');
  assert.equal(cfg.host, '0.0.0.0');
}

// Default config path is ~/.chatao/config.json.
{
  const cfg = resolveMachineConfig({ env: { ...fullEnv }, homeDir });
  assert.equal(cfg.configFile, path.join(homeDir, '.chatao', 'config.json'));
}

// Invalid JSON -> error naming the file, never silent fallback.
{
  const file = writeConfig('bad.json', '{ not json');
  assert.throws(
    () => resolveMachineConfig({ env: { CHATAO_CONFIG: file, ...fullEnv }, homeDir }),
    (err: Error) => err.message.includes(file) && err.message.includes('invalid JSON'),
  );
}

// Wrong types -> error naming file + field.
{
  const file = writeConfig('bad-port.json', JSON.stringify({ port: '9999' }));
  assert.throws(
    () => resolveMachineConfig({ env: { CHATAO_CONFIG: file, ...fullEnv }, homeDir }),
    (err: Error) => err.message.includes(file) && err.message.includes('"port"'),
  );
  const file2 = writeConfig('bad-export.json', JSON.stringify({ exportDir: 42 }));
  assert.throws(
    () => resolveMachineConfig({ env: { CHATAO_CONFIG: file2, ...fullEnv }, homeDir }),
    (err: Error) => err.message.includes(file2) && err.message.includes('"exportDir"'),
  );
  const file3 = writeConfig('bad-top.json', '[1,2]');
  assert.throws(
    () => resolveMachineConfig({ env: { CHATAO_CONFIG: file3, ...fullEnv }, homeDir }),
    (err: Error) => err.message.includes(file3),
  );
}

// Unknown keys warn and are ignored; known keys still apply.
{
  const file = writeConfig(
    'unknown.json',
    JSON.stringify({ exportDir: '/known', futureSetting: true }),
  );
  const warnings: string[] = [];
  const cfg = resolveMachineConfig({
    env: { CHATAO_CONFIG: file, CHATAO_DB: '/env/db.sqlite', PORT: '8787', HOST: '127.0.0.1' },
    homeDir,
    warn: (m) => warnings.push(m),
  });
  assert.equal(cfg.exportDir, '/known');
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0]!.includes('futureSetting'));
}

// Relative path resolves as-is against cwd (documented behavior).
{
  const file = writeConfig('relative.json', JSON.stringify({ exportDir: 'relative/exports' }));
  const cfg = resolveMachineConfig({
    env: { CHATAO_CONFIG: file, CHATAO_DB: '/env/db.sqlite', PORT: '8787', HOST: '127.0.0.1' },
    homeDir,
  });
  assert.equal(cfg.exportDir, path.resolve('relative/exports'));
}

console.log('config-file ok');
