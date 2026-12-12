/**
 * Room flows: seed, persist, fan-out, and replace mentions on send.
 * Run: npm run test:room-flows -w @chatao/server
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { mentionedBotIds, mentionsFromMessage, HUMAN_NODE_ID } from '@chatao/protocol';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-flows-'));
process.env.CHATAO_DB = path.join(dir, 't.sqlite');
process.env.CHATAO_SEED = '1';

const { initDb, closeDb, getDb } = await import('../src/db/index.ts');
const { migrateSchema } = await import('../src/db/migrate.ts');
const { SEED_CHAIN_FLOW, SEED_PUBLIC_ROOMS } = await import('../src/seed/defaults.ts');
const { seedLocalDev } = await import('../src/seed/local-dev.ts');
const { getRoomById, updateRoom } = await import('../src/repos/rooms.ts');
const { createFlow, deleteFlow, getFlowById, parseFlowGraphInput, updateFlow } = await import(
  '../src/repos/flows.ts'
);
const { prepareDurableMessage } = await import('../src/ws/prepare-message.ts');

initDb();
migrateSchema();
seedLocalDev();

const chain = getRoomById(SEED_PUBLIC_ROOMS.chain.id);
assert.ok(chain);
assert.equal(chain.flowId, SEED_CHAIN_FLOW.id);
const seeded = getFlowById(SEED_CHAIN_FLOW.id);
assert.ok(seeded);
assert.equal(seeded.name, 'Chain');
assert.equal(seeded.impl, 'chain');
assert.deepEqual(seeded.graph.nodes, []);
assert.deepEqual(seeded.graph.edges, []);

for (const room of [
  SEED_PUBLIC_ROOMS.english,
  SEED_PUBLIC_ROOMS.hub,
  SEED_PUBLIC_ROOMS.devTeam,
  SEED_PUBLIC_ROOMS.docAnalysis,
]) {
  const row = getRoomById(room.id);
  assert.ok(row, room.id);
  assert.equal(row.flowId, null, `${room.name} starts with no flow`);
}

getDb()
  .prepare(`UPDATE flows SET graph_json = ? WHERE id = ?`)
  .run(
    JSON.stringify({
      nodes: [
        { id: 'bot_seed_brief', kind: 'bot' },
        { id: 'bot_seed_polish', kind: 'bot' },
      ],
      edges: [{ from: 'bot_seed_brief', to: 'bot_seed_polish' }],
    }),
    SEED_CHAIN_FLOW.id,
  );

const brief = { id: 'bot_seed_brief', kind: 'bot' as const, displayName: 'Brief' };
const outlineId = 'bot_seed_outline';
const composeId = 'bot_seed_compose';

const replaced = prepareDurableMessage({
  roomId: chain.id,
  sender: brief,
  text: `Ready @Compose (id=${composeId} kind=bot) and @G (id=user_seed_admin kind=user)`,
});
assert.deepEqual(mentionedBotIds(replaced.mentions), [outlineId]);
assert.equal(replaced.mentions.length, 1);
assert.match(replaced.text, new RegExp(`id=${outlineId} kind=bot`));
assert.doesNotMatch(replaced.text, new RegExp(`id=${composeId}`));
const roundTrip = mentionsFromMessage(replaced);
assert.deepEqual(mentionedBotIds(roundTrip), [outlineId]);
assert.equal(roundTrip.length, 1);

const finished = prepareDurableMessage({
  roomId: chain.id,
  sender: { id: 'bot_seed_polish', kind: 'bot', displayName: 'Polish' },
  text: 'Shipped @Brief (id=bot_seed_brief kind=bot) @Admin (id=user_seed_admin kind=user)',
});
assert.deepEqual(mentionedBotIds(finished.mentions), []);
assert.equal(finished.mentions.some((mention) => mention.id === 'user_seed_admin'), true);
assert.doesNotMatch(finished.text, /kind=bot/);

const outsider = prepareDurableMessage({
  roomId: chain.id,
  sender: { id: 'bot_seed_designer', kind: 'bot', displayName: 'Designer' },
  text: `Ping @Compose (id=${composeId} kind=bot)`,
});
assert.equal(outsider.text.startsWith('Ping '), true);
assert.deepEqual(mentionedBotIds(outsider.mentions), [composeId]);

const human = prepareDurableMessage({
  roomId: chain.id,
  sender: { id: 'user_seed_admin', kind: 'user', displayName: 'Admin' },
  text: `Start @Compose (id=${composeId} kind=bot)`,
});
assert.deepEqual(mentionedBotIds(human.mentions), [composeId]);
assert.equal(human.text.includes('Start '), true);

const english = getRoomById(SEED_PUBLIC_ROOMS.english.id)!;
const englishSend = prepareDurableMessage({
  roomId: english.id,
  sender: { id: 'bot_seed_proof', kind: 'bot', displayName: 'Proof' },
  text: 'Keep @Clip (id=bot_seed_clip kind=bot)',
});
assert.deepEqual(mentionedBotIds(englishSend.mentions), ['bot_seed_clip']);
assert.equal(englishSend.text, 'Keep @Clip (id=bot_seed_clip kind=bot)');

const fanout = parseFlowGraphInput({
  nodes: [
    { id: HUMAN_NODE_ID, kind: 'human' },
    { id: 'bot_seed_designer', kind: 'bot' },
    { id: 'bot_seed_developer', kind: 'bot' },
    { id: 'bot_seed_tester', kind: 'bot' },
  ],
  edges: [
    { from: HUMAN_NODE_ID, to: 'bot_seed_designer' },
    { from: 'bot_seed_designer', to: 'bot_seed_developer' },
    { from: 'bot_seed_designer', to: 'bot_seed_tester' },
    { from: 'bot_seed_developer', to: 'bot_seed_designer' },
    { from: 'bot_seed_tester', to: 'bot_seed_designer' },
    { from: 'bot_seed_designer', to: HUMAN_NODE_ID },
  ],
});
assert.equal(fanout.ok, true);
if (!fanout.ok) throw new Error('expected a valid graph');
const unknownBot = parseFlowGraphInput({
  nodes: [{ id: 'bot_missing', kind: 'bot' }],
  edges: [],
});
assert.equal(unknownBot.ok, false);

const savedFlow = createFlow({
  name: 'Dispatch',
  graph: fanout.graph,
  createdBy: 'user_seed_admin',
});
const assigned = updateRoom(english.id, { flowId: savedFlow.id });
assert.equal(assigned?.flowId, savedFlow.id);
const renamed = updateRoom(english.id, { name: 'English renamed' });
assert.equal(renamed?.name, 'English renamed');
assert.equal(renamed?.flowId, savedFlow.id);

const dispatched = prepareDurableMessage({
  roomId: english.id,
  sender: { id: 'bot_seed_designer', kind: 'bot', displayName: 'Designer' },
  text: 'Plan @Tester (id=bot_seed_tester kind=bot) only',
});
assert.deepEqual(mentionedBotIds(dispatched.mentions), [
  'bot_seed_developer',
  'bot_seed_tester',
]);
assert.equal(
  dispatched.mentions.some((mention) => mention.kind === 'user' && mention.id === 'user_seed_admin'),
  true,
);
assert.match(dispatched.text, /id=bot_seed_developer kind=bot/);
assert.match(dispatched.text, /id=bot_seed_tester kind=bot/);

const back = prepareDurableMessage({
  roomId: english.id,
  sender: { id: 'bot_seed_developer', kind: 'bot', displayName: 'Developer' },
  text: 'Done @Tester (id=bot_seed_tester kind=bot)',
});
assert.deepEqual(mentionedBotIds(back.mentions), ['bot_seed_designer']);

const fromHuman = prepareDurableMessage({
  roomId: english.id,
  sender: { id: 'user_seed_admin', kind: 'user', displayName: 'Admin' },
  text: 'Please @Tester (id=bot_seed_tester kind=bot)',
});
assert.deepEqual(mentionedBotIds(fromHuman.mentions), ['bot_seed_designer']);

const cleared = updateRoom(english.id, { flowId: null, name: 'English' });
assert.equal(cleared?.flowId, null);
const afterClear = prepareDurableMessage({
  roomId: english.id,
  sender: brief,
  text: `Still @Compose (id=${composeId} kind=bot)`,
});
assert.equal(afterClear.text, `Still @Compose (id=${composeId} kind=bot)`);
assert.deepEqual(mentionedBotIds(afterClear.mentions), [composeId]);

assert.equal(
  updateFlow(SEED_CHAIN_FLOW.id, {
    graph: {
      nodes: [{ id: 'bot_seed_polish', kind: 'bot' }],
      edges: [],
    },
  }),
  undefined,
);
assert.equal(deleteFlow(SEED_CHAIN_FLOW.id), false);
assert.equal(getFlowById(SEED_CHAIN_FLOW.id)?.impl, 'chain');
updateRoom(chain.id, { name: 'Chain renamed', flowId: null });
updateRoom(english.id, { flowId: savedFlow.id });
seedLocalDev();
assert.equal(getRoomById(english.id)?.flowId, savedFlow.id);
assert.equal(getRoomById(chain.id)?.flowId, SEED_CHAIN_FLOW.id);
assert.equal(getRoomById(chain.id)?.name, 'Chain');
const restored = getFlowById(SEED_CHAIN_FLOW.id);
assert.equal(restored?.impl, 'chain');
assert.deepEqual(restored?.graph.nodes, []);
assert.deepEqual(restored?.graph.edges, []);

deleteFlow(savedFlow.id);
assert.equal(getFlowById(savedFlow.id), undefined);
assert.equal(getRoomById(english.id)?.flowId, null);

closeDb();

const legacyPath = path.join(dir, 'legacy.sqlite');
const legacy = new DatabaseSync(legacyPath);
legacy.exec(`
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    avatar_url TEXT,
    role TEXT NOT NULL DEFAULT 'user',
    created_at TEXT NOT NULL
  );
  INSERT INTO users (id, username, display_name, password_hash, avatar_url, role, created_at)
  VALUES ('user_seed_admin', 'admin', 'Admin', 'x', NULL, 'admin', '2020-01-01T00:00:00.000Z');
  CREATE TABLE rooms (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    visibility TEXT NOT NULL DEFAULT 'public',
    auto_act_policy TEXT NOT NULL DEFAULT 'decide',
    bot_sequence_json TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  INSERT INTO rooms (id, name, visibility, auto_act_policy, bot_sequence_json, created_by, created_at)
  VALUES
    ('room_seed_chain', 'Chain', 'public', 'mention',
     '["bot_seed_polish","bot_seed_brief"]', 'user_seed_admin', '2020-01-01T00:00:00.000Z'),
    ('room_seed_english', 'English', 'public', 'always',
     '["bot_seed_proof","bot_seed_clip"]', 'user_seed_admin', '2020-01-01T00:00:00.000Z'),
    ('room_seed_hub', 'Hub', 'public', 'mention', NULL, 'user_seed_admin', '2020-01-01T00:00:00.000Z');
`);
legacy.close();

initDb(legacyPath);
migrateSchema();
const migratedChain = getFlowById('flow_seed_chain');
assert.ok(migratedChain);
assert.equal(migratedChain.impl, 'chain');
assert.deepEqual(migratedChain.graph.nodes, []);
assert.deepEqual(migratedChain.graph.edges, []);
assert.equal(getRoomById('room_seed_chain')?.flowId, 'flow_seed_chain');
const migratedSend = prepareDurableMessage({
  roomId: 'room_seed_chain',
  sender: { id: 'bot_seed_brief', kind: 'bot', displayName: 'Brief' },
  text: 'Ready @Polish (id=bot_seed_polish kind=bot)',
});
assert.deepEqual(mentionedBotIds(migratedSend.mentions), ['bot_seed_outline']);
const migratedEnglish = getRoomById('room_seed_english');
assert.ok(migratedEnglish?.flowId);
assert.equal(getFlowById(migratedEnglish.flowId)?.graph.edges.length, 1);
assert.equal(getRoomById('room_seed_hub')?.flowId, null);
const roomCols = getDb()
  .prepare(`PRAGMA table_info(rooms)`)
  .all() as Array<{ name: string }>;
assert.equal(roomCols.some((col) => col.name === 'flow_id'), true);
assert.equal(roomCols.some((col) => col.name === 'bot_sequence_json'), false);

seedLocalDev();
assert.equal(getRoomById('room_seed_chain')?.flowId, SEED_CHAIN_FLOW.id);
assert.equal(getFlowById(SEED_CHAIN_FLOW.id)?.impl, 'chain');
assert.deepEqual(getFlowById(SEED_CHAIN_FLOW.id)?.graph.nodes, []);
assert.equal(getRoomById('room_seed_english')?.flowId, migratedEnglish.flowId);
assert.equal(getRoomById('room_seed_hub')?.flowId, null);

closeDb();
console.log('room flows ok');
