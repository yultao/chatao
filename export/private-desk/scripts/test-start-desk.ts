/**
 * start-desk logs startup steps and prints READY with the bot count.
 * Run: npm run test:start-desk
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desk = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const startDesk = path.join(desk, 'scripts/start-desk.sh');
const launch = JSON.parse(readFileSync(path.join(desk, 'scripts/launch.json'), 'utf8')) as Record<string, unknown> & {
  openai: string[]; baotao: string[]; claude: string[]; curatao: string[]; watcher: string[];
  roomForBot: Record<string, string>;
};
const botKeys = [...launch.openai, ...launch.baotao, ...launch.claude, ...launch.curatao, ...launch.watcher];
const startSrc = readFileSync(startDesk, 'utf8');
assert.match(startSrc, /health check/);
assert.match(startSrc, /reuse desk-state\.json/);
assert.match(startSrc, /started bot/);
assert.match(startSrc, /READY —/);
assert.match(startSrc, /CHATAO_ADMIN_USERNAME:-admin/);
assert.match(startSrc, /CHATAO_DESK_REPROVISION/);
assert.doesNotMatch(startSrc, /printf .*\$CHATAO_PASSWORD/);
assert.doesNotMatch(startSrc, /printf .*\$token/);

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return chunks.length ? (JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>) : {};
}

async function startMockApi() {
  let nextId = 1;
  const server = createServer(async (req, res) => {
    const url = req.url ?? '';
    if (req.method === 'GET' && url === '/api/health') return json(res, 200, { ok: true });
    const body = req.method === 'GET' ? {} : await readBody(req);
    if (req.method === 'POST' && url === '/api/auth/login') {
      return body.username === 'admin' && body.password === '1234'
        ? json(res, 200, { sessionToken: 'session-secret-token' })
        : json(res, 401, { error: 'bad credentials' });
    }
    if (req.method === 'POST' && url === '/api/bots') {
      const id = `bot_${nextId++}`;
      return json(res, 201, { bot: { id }, token: `bot-secret-token-${id}` });
    }
    if (req.method === 'PATCH' && url.startsWith('/api/bots/')) return json(res, 200, { ok: true });
    if (req.method === 'POST' && url === '/api/flows') return json(res, 201, { flow: { id: `flow_${nextId++}` } });
    if (req.method === 'POST' && url === '/api/rooms') {
      return json(res, 201, { room: { id: `room_${nextId++}`, autoActPolicy: body.autoActPolicy ?? 'mention' } });
    }
    if (req.method === 'POST' && /\/api\/rooms\/[^/]+\/bots$/.test(url)) return json(res, 200, { ok: true });
    if (req.method === 'PATCH' && url.startsWith('/api/rooms/')) return json(res, 200, { ok: true });
    json(res, 404, { error: url });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('mock api has no port');
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

function fakeLaunchers(binDir: string) {
  mkdirSync(binDir, { recursive: true });
  const script = '#!/usr/bin/env bash\nfor arg in "$@"; do [[ "$arg" == *write-mcp-config.ts ]] && exit 0; done\nexec sleep 60\n';
  for (const name of ['npm', 'npx']) {
    writeFileSync(path.join(binDir, name), script);
    chmodSync(path.join(binDir, name), 0o755);
  }
}

function waitReady(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`timeout\n${output}`)), 20000);
    const onData = (chunk: Buffer | string) => {
      output += chunk.toString();
      if (/READY — \d+ desk bots started/.test(output)) {
        clearTimeout(timer);
        resolve(output);
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('exit', (code) => {
      if (!/READY — \d+ desk bots started/.test(output)) {
        clearTimeout(timer);
        reject(new Error(`exit ${code}\n${output}`));
      }
    });
  });
}

async function main() {
  const work = mkdtempSync(path.join(tmpdir(), 'chatao-start-desk-'));
  const fakeRoot = path.join(work, 'chatao');
  mkdirSync(fakeRoot);
  writeFileSync(path.join(fakeRoot, 'package.json'), '{"name":"chatao"}\n');
  const healthFail = spawnSync('bash', [startDesk], {
    encoding: 'utf8',
    env: { ...process.env, CHATAO_URL: 'http://127.0.0.1:1', CHATAO_ROOT: fakeRoot },
  });
  assert.notEqual(healthFail.status, 0);
  assert.match(`${healthFail.stdout}${healthFail.stderr}`, /health check failed/);

  fakeLaunchers(path.join(work, 'bin'));
  const mock = await startMockApi();
  const statePath = path.join(work, 'desk-state.json');
  const env = {
    ...process.env,
    PATH: `${path.join(work, 'bin')}:${process.env.PATH}`,
    CHATAO_ROOT: fakeRoot,
    CHATAO_URL: mock.url,
    CHATAO_DESK_STATE: statePath,
    TAOBOT_HOME: path.join(work, 'taobots'),
    CHATAO_USERNAME: '',
    CHATAO_PASSWORD: '',
    CHATAO_ADMIN_USERNAME: '',
    CHATAO_ADMIN_PASSWORD: '',
  };
  try {
    const first = spawn('bash', [startDesk], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const firstOut = await waitReady(first);
    first.kill('SIGTERM');
    assert.match(firstOut, /health check ok/);
    assert.match(firstOut, /login\/provision as admin/);
    assert.match(firstOut, /provision: login ok as admin/);
    assert.match(firstOut, /started bot grammar/);
    assert.match(firstOut, /started bot watcher/);
    assert.match(firstOut, new RegExp(`READY — ${botKeys.length} desk bots started`));
    assert.equal(firstOut.includes('1234'), false);
    assert.equal(firstOut.includes('session-secret-token'), false);
    assert.equal(firstOut.includes('bot-secret-token-'), false);

    const reuse = spawn('bash', [startDesk], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const reuseOut = await waitReady(reuse);
    reuse.kill('SIGTERM');
    assert.match(reuseOut, /reuse desk-state\.json/);
    assert.doesNotMatch(reuseOut, /login\/provision as/);
    assert.match(reuseOut, new RegExp(`READY — ${botKeys.length} desk bots started`));
    assert.equal(reuseOut.includes('bot-secret-token-'), false);
  } finally {
    await mock.close();
  }
  console.log('start-desk logs ok');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
