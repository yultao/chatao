/**
 * Room bot sequence: seed, persist, and replace mentions on send.
 * Run: npm run test:room-sequence -w @chatao/server
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mentionedBotIds, mentionsFromMessage } from '@chatao/protocol';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-sequence-'));
process.env.CHATAO_DB = path.join(dir, 't.sqlite');
process.env.CHATAO_SEED = '1';

const { initDb, closeDb } = await import('../src/db/index.ts');
const { migrateSchema } = await import('../src/db/migrate.ts');
const { CHAIN_BOT_SEQUENCE, SEED_PUBLIC_ROOMS } = await import('../src/seed/defaults.ts');
const { seedLocalDev } = await import('../src/seed/local-dev.ts');
const { getRoomById, parseBotSequenceInput, updateRoom } = await import('../src/repos/rooms.ts');
const { prepareDurableMessage } = await import('../src/ws/prepare-message.ts');

initDb();
migrateSchema();
seedLocalDev();

const chain = getRoomById(SEED_PUBLIC_ROOMS.chain.id);
assert.ok(chain);
assert.deepEqual([...chain.botSequence], [...CHAIN_BOT_SEQUENCE]);
assert.deepEqual(chain.botSequence, [
  'bot_seed_brief',
  'bot_seed_outline',
  'bot_seed_compose',
  'bot_seed_polish',
]);

for (const room of [
  SEED_PUBLIC_ROOMS.english,
  SEED_PUBLIC_ROOMS.hub,
  SEED_PUBLIC_ROOMS.devTeam,
  SEED_PUBLIC_ROOMS.docAnalysis,
]) {
  const row = getRoomById(room.id);
  assert.ok(row, room.id);
  assert.deepEqual(row.botSequence, [], `${room.name} starts with no sequence`);
}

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

const badMember = parseBotSequenceInput(chain.id, ['bot_seed_proof']);
assert.equal(badMember.ok, false);
const duplicate = parseBotSequenceInput(chain.id, ['bot_seed_brief', 'bot_seed_brief']);
assert.equal(duplicate.ok, false);
const reordered = parseBotSequenceInput(chain.id, [
  'bot_seed_polish',
  'bot_seed_brief',
]);
assert.equal(reordered.ok, true);
if (!reordered.ok) throw new Error('expected a valid sequence');

const saved = updateRoom(chain.id, { botSequence: reordered.ids });
assert.deepEqual(saved?.botSequence, ['bot_seed_polish', 'bot_seed_brief']);
const renamed = updateRoom(chain.id, { name: 'Chain renamed' });
assert.equal(renamed?.name, 'Chain renamed');
assert.deepEqual(renamed?.botSequence, ['bot_seed_polish', 'bot_seed_brief']);

const cleared = updateRoom(chain.id, { botSequence: [] });
assert.deepEqual(cleared?.botSequence, []);
const afterClear = prepareDurableMessage({
  roomId: chain.id,
  sender: brief,
  text: `Still @Compose (id=${composeId} kind=bot)`,
});
assert.equal(afterClear.text, `Still @Compose (id=${composeId} kind=bot)`);
assert.deepEqual(mentionedBotIds(afterClear.mentions), [composeId]);

updateRoom(english.id, { botSequence: ['bot_seed_proof', 'bot_seed_clip'] });
updateRoom(chain.id, { name: 'Chain', botSequence: ['bot_seed_polish'] });
seedLocalDev();
assert.deepEqual(getRoomById(english.id)?.botSequence, ['bot_seed_proof', 'bot_seed_clip']);
assert.deepEqual(getRoomById(chain.id)?.botSequence, [...CHAIN_BOT_SEQUENCE]);
assert.equal(getRoomById(chain.id)?.name, 'Chain');

closeDb();
console.log('room sequence ok');
