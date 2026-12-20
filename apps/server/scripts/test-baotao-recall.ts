/**
 * Baotao recall wiring: real server (seeded Robotao) + real
 * openai-stream-bot process + mock agentao endpoint. Proves the bot
 * sends model "contextao" to the configured base URL with the recall
 * duty as system prompt, answers in Robotao without an @mention
 * (autoAct=always, room decide), and the segment auto-exports.
 * Real agentao on the Mac is not covered here.
 * Run: npm run test:baotao-recall -w @chatao/server
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const tsx = path.join(root, 'node_modules', '.bin', 'tsx');
const dir = mkdtempSync(path.join(tmpdir(), 'chatao-baotao-'));
const exportDir = path.join(dir, 'exports');

const CANNED =
  'From your archive: auto-export was approved 2026-12-20 (source: projects/chatao/decisions.md).';

// Mock agentao (OpenAI-compatible). Records chat requests; streams a
// canned recall answer for Baotao, plain JSON for the classifier.
interface ChatRequest {
  model?: string;
  stream?: boolean;
  messages?: Array<{ role: string; content: string }>;
}
const chatRequests: ChatRequest[] = [];
const agentao: Server = createServer((req, res) => {
  if (req.url === '/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'contextao' }] }));
    return;
  }
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', () => {
    const parsed = JSON.parse(body) as ChatRequest;
    chatRequests.push(parsed);
    if (!parsed.stream) {
      // Auto-export classifier call: unusable answer → segment stays _inbox.
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({ choices: [{ message: { content: 'not json' } }] }),
      );
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = (content: string, finish: string | null) =>
      `data: ${JSON.stringify({
        id: 'chatcmpl-stub',
        object: 'chat.completion.chunk',
        created: 0,
        model: 'contextao',
        choices: [{ index: 0, delta: { content }, finish_reason: finish }],
      })}\n\n`;
    res.write(chunk(CANNED, null));
    res.write(chunk('', 'stop'));
    res.end('data: [DONE]\n\n');
  });
});
agentao.listen(0, '127.0.0.1');
await once(agentao, 'listening');
const agentaoPort = (agentao.address() as { port: number }).port;
const agentaoBase = `http://127.0.0.1:${agentaoPort}/v1`;

async function freePort(): Promise<number> {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = (probe.address() as { port: number }).port;
  probe.close();
  await once(probe, 'close');
  return port;
}
const serverPort = await freePort();
const serverBase = `http://127.0.0.1:${serverPort}`;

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

try {
  run('server', ['apps/server/src/index.ts'], {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(serverPort),
    CHATAO_DB: path.join(dir, 't.sqlite'),
    CHATAO_EXPORT_DIR: exportDir,
    CHATAO_CONFIG: path.join(dir, 'no-config.json'),
    CHATAO_AUTO_EXPORT_DEBOUNCE_MS: '200',
    CHATAO_CLASSIFY_BASE_URL: agentaoBase,
    CHATAO_CLASSIFY_MODEL: 'contextao',
  });
  await waitFor('server health', async () => {
    try {
      const res = await fetch(`${serverBase}/api/health`);
      return res.ok;
    } catch {
      return false;
    }
  });

  const login = await fetch(`${serverBase}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: '1234' }),
  });
  assert.equal(login.status, 200);
  const { sessionToken } = (await login.json()) as { sessionToken: string };
  const auth = { 'content-type': 'application/json', authorization: `Bearer ${sessionToken}` };

  // Baotao process exactly as start-all launches it (agentao defaults,
  // placeholder key only to satisfy the OpenAI client).
  run('baotao', ['taobots/openai-stream-bot/src/index.ts'], {
    ...process.env,
    CHATAO_BOT_TOKEN: 'chtb_local_dev_baotao_do_not_use_in_prod',
    CHATAO_ROOM_ID: 'room_seed_robotao',
    CHATAO_URL: serverBase,
    CHATAO_WS_URL: `ws://127.0.0.1:${serverPort}/ws`,
    OPENAI_BASE_URL: agentaoBase,
    OPENAI_MODEL: 'contextao',
    OPENAI_API_KEY: 'ollama',
  });
  // Give the bot a moment to connect/join before asking.
  await new Promise((resolve) => setTimeout(resolve, 2_000));

  // No @mention: Robotao is a single-bot recall room, Baotao always replies.
  const ask = await fetch(`${serverBase}/api/rooms/room_seed_robotao/messages`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ text: 'What did we decide about auto-export?' }),
  });
  assert.equal(ask.status, 201, `ask failed: ${await ask.text()}`);

  let replyText = '';
  await waitFor('Baotao reply in Robotao', async () => {
    const res = await fetch(`${serverBase}/api/rooms/room_seed_robotao/messages`, {
      headers: auth,
    });
    if (!res.ok) return false;
    const { messages } = (await res.json()) as {
      messages: Array<{ sender: { id: string }; text: string }>;
    };
    const reply = messages.find((m) => m.sender.id === 'bot_seed_baotao');
    replyText = reply?.text ?? '';
    return Boolean(reply);
  });
  assert.equal(replyText, CANNED);

  const baotaoRequest = chatRequests.find((r) => r.stream);
  assert.ok(baotaoRequest, 'mock agentao received a streaming chat request');
  assert.equal(baotaoRequest.model, 'contextao');
  const system = baotaoRequest.messages?.find((m) => m.role === 'system')?.content ?? '';
  assert.match(system, /recall bot/);
  assert.match(system, /cite the source file/);
  assert.match(system, /archive does not contain/);
  const user = baotaoRequest.messages?.find((m) => m.role === 'user')?.content ?? '';
  assert.match(user, /What did we decide about auto-export\?/);

  // The Robotao segment auto-exports (classifier answer unusable → _inbox).
  await waitFor('Robotao segment auto-export', () => {
    try {
      return readdirSync(path.join(exportDir, '_inbox')).some((f) =>
        readFileSync(path.join(exportDir, '_inbox', f), 'utf8').includes(CANNED),
      );
    } catch {
      return false;
    }
  });
} finally {
  for (const child of children) child.kill('SIGTERM');
  agentao.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log('test-baotao-recall: ok');
