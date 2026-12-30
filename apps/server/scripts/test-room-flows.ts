/**
 * Room flows: persist, fan-out, and replace mentions on send.
 * Fresh DB has no seed catalog; fixtures are created through repos / HTTP.
 * Run: npm run test:room-flows -w @chatao/server
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  mentionedBotIds,
  mentionsFromMessage,
  CHAIN_FLOW_GRAPH,
  CHECK_FLOW_GRAPH,
  COLLECT_FLOW_GRAPH,
  HUMAN_NODE_ID,
} from '@chatao/protocol';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-flows-'));
process.env.CHATAO_DB = path.join(dir, 't.sqlite');
// Explicit test configuration: server code has no defaults.
process.env.HOST = '127.0.0.1';
process.env.PORT = '0';
process.env.CHATAO_EXPORT_DIR = path.join(dir, 'exports');
process.env.CHATAO_ATTACHMENTS_DIR = path.join(dir, 'attachments');
process.env.CHATAO_CORS_ORIGINS = '*';
process.env.COOKIE_SECURE = '0';
process.env.COOKIE_SAMESITE = 'lax';

process.env.CHATAO_SEED = '0';

const { initDb, closeDb, getDb } = await import('../src/db/index.ts');
const { seedLocalDev } = await import('../src/seed/local-dev.ts');
const { createBot, getBotById, updateBotProfile } = await import('../src/repos/bots.ts');
const { createUser } = await import('../src/repos/users.ts');
const { addRoomMember, createRoom, getRoomById, updateRoom } = await import('../src/repos/rooms.ts');
const { createFlow, deleteFlow, getFlowById, parseFlowGraphInput, updateFlow } = await import(
  '../src/repos/flows.ts'
);
const { prepareDurableMessage } = await import('../src/ws/prepare-message.ts');
const { createApp } = await import('../src/http/app.ts');
const { createServer } = await import('node:http');

initDb();
seedLocalDev();

assert.equal(getDb().prepare(`SELECT COUNT(*) AS n FROM rooms`).get() && (getDb().prepare(`SELECT COUNT(*) AS n FROM rooms`).get() as { n: number }).n, 0);

const admin = createUser({ username: 'admin', password: 'pass1234', displayName: 'Admin', role: 'admin' });
const guest = createUser({ username: 'guest', password: 'pass1234', displayName: 'Guest' });

function bot(name: string, autoAct: 'always' | 'mention' = 'mention') {
  return createBot({
    name,
    createdBy: admin.id,
    description: `${name} duty`,
    capabilities: ['chat'],
    autoAct,
  }).bot;
}

const brief = bot('Brief');
const outline = bot('Outline');
const compose = bot('Compose');
const polish = bot('Polish');
const grammar = bot('Grammar', 'always');
const concise = bot('Concise', 'always');
const product = bot('Product');
const designer = bot('Designer');
const architect = bot('Architect');
const worker = bot('Worker');
const checker = bot('Checker');
const dispatcher = bot('Dispatcher');
const survey = bot('Survey');
const researcher = bot('Researcher');
const reviewer = bot('Reviewer');

function remapChain() {
  const map: Record<string, string> = {
    bot_seed_brief: brief.id,
    bot_seed_outline: outline.id,
    bot_seed_compose: compose.id,
    bot_seed_polish: polish.id,
  };
  return {
    nodes: CHAIN_FLOW_GRAPH.nodes.map((n) => ({ ...n, id: map[n.id] ?? n.id })),
    edges: CHAIN_FLOW_GRAPH.edges.map((e) => ({ ...e, from: map[e.from] ?? e.from, to: map[e.to] ?? e.to })),
  };
}

const chainFlow = createFlow({ name: 'Chain', graph: remapChain(), createdBy: admin.id });
const chain = createRoom({ name: 'Chain', createdBy: admin.id, autoActPolicy: 'mention' });
for (const b of [brief, outline, compose, polish]) {
  addRoomMember({ roomId: chain.id, actorId: b.id, actorKind: 'bot', displayName: b.name });
}
updateRoom(chain.id, { flowId: chainFlow.id });
assert.equal(getRoomById(chain.id)?.flowId, chainFlow.id);
assert.equal(getRoomById(chain.id)?.autoActPolicy, 'mention');

const collectFlow = createFlow({
  name: 'Collect',
  graph: {
    nodes: COLLECT_FLOW_GRAPH.nodes.map((n) => ({
      ...n,
      id:
        n.id === 'bot_seed_dispatcher'
          ? dispatcher.id
          : n.id === 'bot_seed_survey'
            ? survey.id
            : n.id === 'bot_seed_researcher'
              ? researcher.id
              : n.id === 'bot_seed_reviewer'
                ? reviewer.id
                : n.id,
    })),
    edges: COLLECT_FLOW_GRAPH.edges.map((e) => {
      const map: Record<string, string> = {
        bot_seed_dispatcher: dispatcher.id,
        bot_seed_survey: survey.id,
        bot_seed_researcher: researcher.id,
        bot_seed_reviewer: reviewer.id,
      };
      return { ...e, from: map[e.from] ?? e.from, to: map[e.to] ?? e.to };
    }),
  },
  createdBy: admin.id,
});
assert.ok(getFlowById(collectFlow.id));

const checkFlow = createFlow({
  name: 'Check',
  graph: {
    nodes: CHECK_FLOW_GRAPH.nodes.map((n) => ({
      ...n,
      id: n.id === 'bot_seed_worker' ? worker.id : n.id === 'bot_seed_checker' ? checker.id : n.id,
    })),
    edges: CHECK_FLOW_GRAPH.edges.map((e) => {
      const map: Record<string, string> = { bot_seed_worker: worker.id, bot_seed_checker: checker.id };
      return { ...e, from: map[e.from] ?? e.from, to: map[e.to] ?? e.to };
    }),
  },
  createdBy: admin.id,
});
assert.ok(getFlowById(checkFlow.id));

const replaced = prepareDurableMessage({
  roomId: chain.id,
  sender: { id: brief.id, kind: 'bot', displayName: 'Brief' },
  text: `Ready @Compose (id=${compose.id} kind=bot) and @Admin (id=${admin.id} kind=user)`,
});
assert.deepEqual(mentionedBotIds(replaced.mentions), [outline.id]);
assert.equal(replaced.mentions.length, 1);
assert.match(replaced.text, new RegExp(`id=${outline.id} kind=bot`));
assert.doesNotMatch(replaced.text, new RegExp(`id=${compose.id}`));
const roundTrip = mentionsFromMessage(replaced);
assert.deepEqual(mentionedBotIds(roundTrip), [outline.id]);

const finished = prepareDurableMessage({
  roomId: chain.id,
  sender: { id: polish.id, kind: 'bot', displayName: 'Polish' },
  text: `Shipped @Brief (id=${brief.id} kind=bot) @Admin (id=${admin.id} kind=user)`,
});
assert.deepEqual(mentionedBotIds(finished.mentions), []);
assert.equal(finished.mentions.some((mention) => mention.id === admin.id), true);

const outsider = prepareDurableMessage({
  roomId: chain.id,
  sender: { id: product.id, kind: 'bot', displayName: 'Product' },
  text: `Ping @Compose (id=${compose.id} kind=bot)`,
});
assert.deepEqual(mentionedBotIds(outsider.mentions), [compose.id]);

const human = prepareDurableMessage({
  roomId: chain.id,
  sender: { id: admin.id, kind: 'user', displayName: 'Admin' },
  text: `Start @Compose (id=${compose.id} kind=bot)`,
});
assert.deepEqual(mentionedBotIds(human.mentions), [compose.id]);

const glass = createRoom({ name: 'Glass', createdBy: admin.id, autoActPolicy: 'decide' });
addRoomMember({ roomId: glass.id, actorId: grammar.id, actorKind: 'bot' });
addRoomMember({ roomId: glass.id, actorId: concise.id, actorKind: 'bot' });
const glassSend = prepareDurableMessage({
  roomId: glass.id,
  sender: { id: grammar.id, kind: 'bot', displayName: 'Grammar' },
  text: `Keep @Clip (id=${concise.id} kind=bot)`,
});
assert.deepEqual(mentionedBotIds(glassSend.mentions), [concise.id]);

// Self-mention never wakes the sender: quoting a message that @-mentioned
// the quoter copies the token, but only other bots stay in the wake list.
const selfQuote = prepareDurableMessage({
  roomId: glass.id,
  sender: { id: grammar.id, kind: 'bot', displayName: 'Grammar' },
  text: `You said "@Grammar (id=${grammar.id} kind=bot) fix this" — @Concise (id=${concise.id} kind=bot) thoughts?`,
});
assert.deepEqual(mentionedBotIds(selfQuote.mentions), [concise.id]);
const selfOnly = prepareDurableMessage({
  roomId: glass.id,
  sender: { id: grammar.id, kind: 'bot', displayName: 'Grammar' },
  text: `Quoting "@Grammar (id=${grammar.id} kind=bot)" back at myself`,
  mentions: [{ id: grammar.id, kind: 'bot', displayName: 'Grammar' }],
});
assert.deepEqual(mentionedBotIds(selfOnly.mentions), []);

const fanout = parseFlowGraphInput({
  nodes: [
    { id: HUMAN_NODE_ID, kind: 'human' },
    { id: product.id, kind: 'bot' },
    { id: designer.id, kind: 'bot' },
    { id: architect.id, kind: 'bot' },
  ],
  edges: [
    { from: HUMAN_NODE_ID, to: product.id },
    { from: product.id, to: designer.id },
    { from: product.id, to: architect.id },
    { from: designer.id, to: product.id },
    { from: architect.id, to: product.id },
    { from: product.id, to: HUMAN_NODE_ID },
  ],
});
assert.equal(fanout.ok, true);
if (!fanout.ok) throw new Error('expected a valid graph');

const savedFlow = createFlow({ name: 'Dispatch', graph: fanout.graph, createdBy: admin.id });
const assigned = updateRoom(glass.id, { flowId: savedFlow.id });
assert.equal(assigned?.flowId, savedFlow.id);
assert.equal(assigned?.autoActPolicy, 'mention');
const locked = updateRoom(glass.id, { autoActPolicy: 'decide' });
assert.equal(locked?.flowId, savedFlow.id);
assert.equal(locked?.autoActPolicy, 'mention');

const renamedFlow = updateFlow(chainFlow.id, { name: 'Chain (renamed)' });
assert.equal(renamedFlow?.name, 'Chain (renamed)');
assert.equal(deleteFlow(chainFlow.id), true);
assert.equal(getFlowById(chainFlow.id), undefined);
assert.equal(getRoomById(chain.id)?.flowId ?? null, null);

const registered = updateBotProfile(grammar.id, {
  runtime: { implementation: 'openai-stream', model: 'test-model' },
});
assert.equal(registered.name, 'Grammar');
assert.equal(registered.description, 'Grammar duty');
updateBotProfile(grammar.id, { name: 'Mr. Grammar' });
const after = updateBotProfile(grammar.id, {
  runtime: { implementation: 'openai-stream', model: 'other-model' },
});
assert.equal(after.name, 'Mr. Grammar');

const httpServer = createServer(createApp());
await new Promise<void>((resolve) => {
  httpServer.listen(0, '127.0.0.1', () => resolve());
});
const httpPort = (httpServer.address() as { port: number }).port;

async function api(
  pathname: string,
  opts: { method?: string; token?: string; body?: unknown } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`http://127.0.0.1:${httpPort}${pathname}`, {
    method: opts.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
}

try {
  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { username: 'admin', password: 'pass1234' },
  });
  assert.equal(login.status, 200);
  const token = login.body.sessionToken;
  assert.equal(typeof token, 'string');

  const created = await api('/api/rooms', {
    method: 'POST',
    token: token as string,
    body: { name: 'Policy lock', autoActPolicy: 'decide' },
  });
  assert.equal(created.status, 201);
  const roomId = (created.body.room as { id: string }).id;

  const flowCreate = await api('/api/flows', {
    method: 'POST',
    token: token as string,
    body: { name: 'Live chain', graph: remapChain() },
  });
  assert.equal(flowCreate.status, 201);
  const liveFlowId = (flowCreate.body.flow as { id: string }).id;

  const assignedHttp = await api(`/api/rooms/${roomId}`, {
    method: 'PATCH',
    token: token as string,
    body: { flowId: liveFlowId },
  });
  assert.equal(assignedHttp.status, 200);
  assert.equal((assignedHttp.body.room as { flowId: string }).flowId, liveFlowId);
  assert.equal((assignedHttp.body.room as { autoActPolicy: string }).autoActPolicy, 'mention');

  const guestLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { username: guest.username, password: 'pass1234' },
  });
  assert.equal(guestLogin.status, 200);

  const listed = await api('/api/rooms', { token: token as string });
  assert.equal(listed.status, 200);
} finally {
  await new Promise<void>((resolve, reject) => {
    httpServer.close((err) => (err ? reject(err) : resolve()));
  });
}

closeDb();
console.log('room flows ok');
