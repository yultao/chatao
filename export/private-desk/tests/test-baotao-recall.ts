/**
 * Baotao recall wiring: public server (no seed) + HTTP-created Baotao
 * and Robotao + real openai-stream-bot process + mock agentao endpoint.
 * Proves the bot sends model "projects" to the configured base URL with
 * the recall duty as system prompt, answers in Robotao without an
 * @mention (autoAct=always, room decide), and the segment auto-exports.
 * Real agentao on the Mac is not covered here.
 * Run from a chatao checkout:
 *   CHATAO_ROOT=$PWD npx tsx export/private-desk/tests/test-baotao-recall.ts
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const deskRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = process.env.CHATAO_ROOT?.trim() || path.resolve(deskRoot, '../..');
const tsx = path.join(root, 'node_modules', '.bin', 'tsx');
const dir = mkdtempSync(path.join(tmpdir(), 'chatao-baotao-'));
const exportDir = path.join(dir, 'exports');
const adminUser = 'deskadmin';
const adminPass = 'desk-admin-pass';

const CANNED =
  'From your archive: auto-export was approved 2026-12-20 (source: projects/chatao/decisions.md).';

function parseDuty(file: string): string {
  const raw = readFileSync(file, 'utf8');
  const match = raw.match(/^---\n[\s\S]*?\n---\n?([\s\S]*)$/);
  if (!match) throw new Error(`${file}: missing frontmatter`);
  return match[1]!.replace(/\n+$/, '');
}

const baotaoDuty = parseDuty(path.join(deskRoot, 'catalog/bots/baotao.md'));

// Mock agentao (OpenAI-compatible). Records chat requests; streams a
// canned recall answer for Baotao. The server itself must never call a
// model (pure chatroom; classification is the Curatao bot's job).
interface ChatRequest {
  model?: string;
  stream?: boolean;
  messages?: Array<{ role: string; content: string }>;
}
const chatRequests: ChatRequest[] = [];
const agentao: Server = createServer((req, res) => {
  if (req.url === '/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'projects' }] }));
    return;
  }
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', () => {
    const parsed = JSON.parse(body) as ChatRequest;
    chatRequests.push(parsed);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = (content: string, finish: string | null) =>
      `data: ${JSON.stringify({
        id: 'chatcmpl-stub',
        object: 'chat.completion.chunk',
        created: 0,
        model: 'projects',
        choices: [{ index: 0, delta: { content }, finish_reason: finish }],
      })}\n\n`;
    res.write(chunk(CANNED, null));
    res.write(chunk('', 'stop'));
    res.end('data: [DONE]\n\n');
  });
});
async function freePort(): Promise<number> {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = (probe.address() as { port: number }).port;
  probe.close();
  await once(probe, 'close');
  return port;
}

const children: ChildProcess[] = [];
function run(name: string, args: string[], env: NodeJS.ProcessEnv): ChildProcess {
  const child = spawn(tsx, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout?.on('data', (d: Buffer) => process.stdout.write(`[${name}] ${d}`));
  child.stderr?.on('data', (d: Buffer) => process.stderr.write(`[${name}] ${d}`));
  children.push(child);
  return child;
}

async function waitFor(label: string, predicate: () => Promise<boolean> | boolean, timeoutMs = 20_000): Promise<void> {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function main(): Promise<void> {
agentao.listen(0, '127.0.0.1');
await once(agentao, 'listening');
const agentaoPort = (agentao.address() as { port: number }).port;
const agentaoBase = `http://127.0.0.1:${agentaoPort}/v1`;
const serverPort = await freePort();
const serverBase = `http://127.0.0.1:${serverPort}`;

async function api(
  pathname: string,
  init: { method?: string; token?: string; body?: unknown } = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${serverBase}${pathname}`, {
    method: init.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

try {
  run('server', ['apps/server/src/index.ts'], {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(serverPort),
    CHATAO_DB: path.join(dir, 't.sqlite'),
    CHATAO_EXPORT_DIR: exportDir,
    CHATAO_CONFIG: path.join(dir, 'no-config.json'),
    CHATAO_AUTO_EXPORT_DEBOUNCE_MS: '200',
    CHATAO_SEED: '0',
    CHATAO_ADMIN_USERNAME: adminUser,
    CHATAO_ADMIN_PASSWORD: adminPass,
  });
  await waitFor('server health', async () => {
    try {
      const res = await fetch(`${serverBase}/api/health`);
      return res.ok;
    } catch {
      return false;
    }
  });

  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { username: adminUser, password: adminPass },
  });
  assert.equal(login.status, 200, `login failed: ${JSON.stringify(login.json)}`);
  const sessionToken = String(login.json.sessionToken ?? '');
  assert.ok(sessionToken);

  const createdBot = await api('/api/bots', {
    method: 'POST',
    token: sessionToken,
    body: {
      name: 'Baotao',
      description: baotaoDuty,
      capabilities: ['chat'],
      autoAct: 'always',
    },
  });
  assert.equal(createdBot.status, 201, `create bot failed: ${JSON.stringify(createdBot.json)}`);
  const bot = createdBot.json.bot as { id: string };
  const botToken = String(createdBot.json.token ?? '');
  assert.ok(bot?.id && botToken);

  const createdRoom = await api('/api/rooms', {
    method: 'POST',
    token: sessionToken,
    body: { name: 'Robotao', visibility: 'public', autoActPolicy: 'decide', autoExport: true },
  });
  assert.equal(createdRoom.status, 201, `create room failed: ${JSON.stringify(createdRoom.json)}`);
  const room = createdRoom.json.room as { id: string };
  assert.ok(room?.id);

  const invited = await api(`/api/rooms/${room.id}/bots`, {
    method: 'POST',
    token: sessionToken,
    body: { botId: bot.id },
  });
  assert.equal(invited.status, 201, `invite failed: ${JSON.stringify(invited.json)}`);

  run('baotao', ['taobots/openai-stream-bot/src/index.ts'], {
    ...process.env,
    CHATAO_BOT_TOKEN: botToken,
    CHATAO_ROOM_ID: room.id,
    CHATAO_URL: serverBase,
    CHATAO_WS_URL: `ws://127.0.0.1:${serverPort}/ws`,
    OPENAI_BASE_URL: agentaoBase,
    OPENAI_MODEL: 'projects',
    OPENAI_API_KEY: 'ollama',
  });
  await new Promise((resolve) => setTimeout(resolve, 2_000));

  const ask = await api(`/api/rooms/${room.id}/messages`, {
    method: 'POST',
    token: sessionToken,
    body: { text: 'What did we decide about auto-export?' },
  });
  assert.equal(ask.status, 201, `ask failed: ${JSON.stringify(ask.json)}`);

  let replyText = '';
  await waitFor('Baotao reply in Robotao', async () => {
    const res = await fetch(`${serverBase}/api/rooms/${room.id}/messages`, {
      headers: { authorization: `Bearer ${sessionToken}` },
    });
    if (!res.ok) return false;
    const { messages } = (await res.json()) as {
      messages: Array<{ sender: { id: string }; text: string }>;
    };
    const reply = messages.find((m) => m.sender.id === bot.id);
    replyText = reply?.text ?? '';
    return Boolean(reply);
  });
  assert.equal(replyText, CANNED);

  const baotaoRequest = chatRequests.find((r) => r.stream);
  assert.ok(baotaoRequest, 'mock agentao received a streaming chat request');
  assert.equal(baotaoRequest.model, 'projects');
  const system = baotaoRequest.messages?.find((m) => m.role === 'system')?.content ?? '';
  assert.match(system, /recall bot/);
  assert.match(system, /cite the source file/);
  assert.match(system, /archive does not contain/);
  const user = baotaoRequest.messages?.find((m) => m.role === 'user')?.content ?? '';
  assert.match(user, /What did we decide about auto-export\?/);

  await waitFor('Robotao segment auto-export', () => {
    try {
      return readdirSync(path.join(exportDir, '_inbox')).some((f) => {
        const md = readFileSync(path.join(exportDir, '_inbox', f), 'utf8');
        return md.includes(CANNED) && /^classification: null$/m.test(md);
      });
    } catch {
      return false;
    }
  });
  assert.ok(
    chatRequests.every((r) => r.stream),
    'server made no non-streaming (classifier) model call',
  );
} finally {
  for (const child of children) child.kill('SIGTERM');
  agentao.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log('test-baotao-recall: ok');
}

void main();
