/**
 * Room flows: seed, persist, fan-out, and replace mentions on send.
 * Run: npm run test:room-flows -w @chatao/server
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  mentionedBotIds,
  mentionsFromMessage,
  shouldAutoAct,
  CHAIN_FLOW_GRAPH,
  CHECK_FLOW_GRAPH,
  COLLECT_FLOW_GRAPH,
  CHECK_DECISION_NODE_ID,
  COLLECT_JOIN_NODE_ID,
  HUMAN_NODE_ID,
} from '@chatao/protocol';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-flows-'));
process.env.CHATAO_DB = path.join(dir, 't.sqlite');
process.env.CHATAO_SEED = '1';

const { initDb, closeDb, getDb } = await import('../src/db/index.ts');
const { migrateSchema } = await import('../src/db/migrate.ts');
const {
  SEED_BOTS,
  SEED_CHAIN_FLOW,
  SEED_CHECK_FLOW,
  SEED_COLLECT_FLOW,
  SEED_PUBLIC_ROOMS,
  SEED_USERS,
} = await import('../src/seed/defaults.ts');
const { seedLocalDev } = await import('../src/seed/local-dev.ts');
const { createBot, getBotById, updateBotProfile } = await import('../src/repos/bots.ts');
const { insertMessage, listRoomMessages } = await import('../src/repos/messages.ts');
const { getRoomById, listRoomMembers, updateRoom } = await import('../src/repos/rooms.ts');
const { createFlow, deleteFlow, getFlowById, parseFlowGraphInput, updateFlow } = await import(
  '../src/repos/flows.ts'
);
const { prepareDurableMessage } = await import('../src/ws/prepare-message.ts');

initDb();
migrateSchema();
seedLocalDev();

// Fresh DB: seed creates all initial data.
assert.equal(Object.values(SEED_PUBLIC_ROOMS).every((room) => getRoomById(room.id)), true);
assert.equal(Object.values(SEED_BOTS).every((bot) => getBotById(bot.id)), true);
assert.ok(getFlowById(SEED_CHAIN_FLOW.id));
assert.ok(getFlowById(SEED_COLLECT_FLOW.id));
assert.ok(getFlowById(SEED_CHECK_FLOW.id));
// Existing user row is DB-owned: seed does not reset name/password/role.
const originalAdminHash = (
  getDb().prepare(`SELECT password_hash FROM users WHERE id = ?`).get(SEED_USERS.admin.id) as {
    password_hash: string;
  }
).password_hash;
getDb()
  .prepare(`UPDATE users SET display_name = 'Renamed Admin', password_hash = 'kept-hash', role = 'user' WHERE id = ?`)
  .run(SEED_USERS.admin.id);
seedLocalDev();
const keptAdmin = getDb()
  .prepare(`SELECT display_name, password_hash, role FROM users WHERE id = ?`)
  .get(SEED_USERS.admin.id) as { display_name: string; password_hash: string; role: string };
assert.equal(keptAdmin.display_name, 'Renamed Admin');
assert.equal(keptAdmin.password_hash, 'kept-hash');
assert.equal(keptAdmin.role, 'user');
getDb()
  .prepare(`UPDATE users SET display_name = 'Admin', password_hash = ?, role = 'admin' WHERE id = ?`)
  .run(originalAdminHash, SEED_USERS.admin.id);
// Membership display_name is DB-owned.
getDb()
  .prepare(`UPDATE room_members SET display_name = 'Kept Member Name' WHERE room_id = ? AND actor_id = ?`)
  .run(SEED_PUBLIC_ROOMS.glass.id, SEED_USERS.admin.id);
seedLocalDev();
assert.equal(
  listRoomMembers(SEED_PUBLIC_ROOMS.glass.id).find((m) => m.actor_id === SEED_USERS.admin.id)
    ?.display_name,
  'Kept Member Name',
);

const chain = getRoomById(SEED_PUBLIC_ROOMS.chain.id);
assert.ok(chain);
assert.equal(chain.flowId, SEED_CHAIN_FLOW.id);
assert.equal(chain.autoActPolicy, 'mention');
assert.equal(chain.created_by, SEED_USERS.admin.id);
const collectRoom = getRoomById(SEED_PUBLIC_ROOMS.collect.id);
assert.ok(collectRoom);
assert.equal(collectRoom.name, 'Collect');
assert.equal(collectRoom.flowId, SEED_COLLECT_FLOW.id);
assert.equal(collectRoom.autoActPolicy, 'mention');
assert.equal(collectRoom.visibility, 'public');
assert.equal(collectRoom.created_by, SEED_USERS.admin.id);
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.glass.id)?.name, 'Glass');
const glassRoster = [
  { id: 'bot_seed_grammar', name: 'Grammar', autoAct: 'always' as const },
  { id: 'bot_seed_concise', name: 'Concise', autoAct: 'always' as const },
  { id: 'bot_seed_enrich', name: 'Enrich', autoAct: 'always' as const },
  { id: 'bot_seed_rephrase', name: 'Rephrase', autoAct: 'always' as const },
  { id: 'bot_seed_chinese', name: 'Chinese', autoAct: 'always' as const, duty: /given English, write the Chinese/ },
  { id: 'bot_seed_english', name: 'English', autoAct: 'mention' as const, duty: /given Chinese, write the English/ },
  { id: 'bot_seed_teacher', name: 'Teacher', autoAct: 'mention' as const, duty: /English-speaking culture/ },
] as const;
for (const spec of glassRoster) {
  const bot = getBotById(spec.id);
  assert.ok(bot, spec.id);
  assert.equal(bot.name, spec.name);
  assert.equal(bot.auto_act, spec.autoAct);
  // No bot duty carries a [SILENT] instruction.
  assert.doesNotMatch(bot.description ?? '', /\[SILENT\]/, spec.id);
  if ('duty' in spec) assert.match(bot.description ?? '', spec.duty);
}
const englishBot = getBotById('bot_seed_english');
assert.ok(englishBot);
assert.doesNotMatch(englishBot.description ?? '', /like a teacher|English-speaking culture/);
const teacherBot = getBotById('bot_seed_teacher');
assert.ok(teacherBot);
assert.match(teacherBot.description ?? '', /do not translate/i);
assert.match(teacherBot.description ?? '', /unless you are mentioned/);
assert.deepEqual(
  listRoomMembers(SEED_PUBLIC_ROOMS.glass.id)
    .filter((member) => member.actor_kind === 'bot')
    .map((member) => member.actor_id)
    .sort(),
  glassRoster.map((spec) => spec.id).sort(),
);
// Insert-only seed: a saved profile is DB-owned and never overwritten.
getDb()
  .prepare(`UPDATE bots SET name = ?, description = ? WHERE id = ?`)
  .run('Saved name', 'saved duty that must stay', 'bot_seed_chinese');
seedLocalDev();
assert.equal(getBotById('bot_seed_chinese')?.name, 'Saved name');
assert.equal(getBotById('bot_seed_chinese')?.description, 'saved duty that must stay');
getDb().prepare(`UPDATE bots SET description = '' WHERE id = ?`).run('bot_seed_chinese');
seedLocalDev();
// Even a blank profile is not refilled — the row exists, the DB owns it.
assert.equal(getBotById('bot_seed_chinese')?.name, 'Saved name');
assert.equal(getBotById('bot_seed_chinese')?.description, '');
// Restore the seeded profile by hand for the checks below.
getDb()
  .prepare(`UPDATE bots SET name = ?, description = ? WHERE id = ?`)
  .run(SEED_BOTS.chinese.name, SEED_BOTS.chinese.description, 'bot_seed_chinese');
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.devs.id)?.name, 'Devs');
assert.equal(getRoomById('room_seed_hub'), undefined);
for (const hubBotId of ['bot_seed_lead', 'bot_seed_hub_scout', 'bot_seed_crafter', 'bot_seed_critic']) {
  assert.equal(getBotById(hubBotId), undefined);
}
const devsRoom = getRoomById(SEED_PUBLIC_ROOMS.devs.id);
assert.ok(devsRoom);
assert.equal(devsRoom.autoActPolicy, 'mention');
assert.equal(devsRoom.flowId, null);
const devRoster = [
  {
    id: 'bot_seed_product',
    name: 'Product',
    capabilities: ['problem framing and scope', 'outcome and success', 'product implementation'],
    asksHuman: true,
  },
  {
    id: 'bot_seed_designer',
    name: 'Designer',
    capabilities: ['interaction and screens', 'interface implementation', 'states and copy'],
    asksHuman: false,
  },
  {
    id: 'bot_seed_architect',
    name: 'Architect',
    capabilities: ['system boundaries', 'data and contracts', 'structural implementation'],
    asksHuman: false,
  },
  {
    id: 'bot_seed_engineer',
    name: 'Engineer',
    capabilities: ['end-to-end implementation', 'running product', 'operational self-checks'],
    asksHuman: false,
  },
  {
    id: 'bot_seed_tester',
    name: 'Tester',
    capabilities: ['risk and checks', 'evidence and repro', 'acceptance verdict'],
    asksHuman: false,
  },
] as const;
for (const spec of devRoster) {
  const bot = getBotById(spec.id);
  assert.ok(bot, spec.id);
  assert.equal(bot.name, spec.name);
  assert.equal(bot.auto_act, 'mention');
  assert.deepEqual(JSON.parse(bot.capabilities_json), [...spec.capabilities]);
  const duty = bot.description ?? '';
  assert.match(duty, /When a role needs a judgment it does not own/);
  assert.match(duty, /Only Product asks the human/);
  assert.doesNotMatch(duty, /\[SILENT\]/);
  assert.match(duty, /No turn order/);
  assert.doesNotMatch(duty, /@Developer|@Tester|@Designer|@Engineer|@Architect|@Quality|@Interface|@Product/);
  assert.doesNotMatch(duty, /hand off|in parallel/i);
  if (spec.asksHuman) {
    assert.match(duty, /You are the only one who asks the human a question/);
  } else {
    assert.match(duty, /Never address the human/);
  }
}
assert.deepEqual(
  listRoomMembers(SEED_PUBLIC_ROOMS.devs.id)
    .filter((member) => member.actor_kind === 'bot')
    .map((member) => member.actor_id)
    .sort(),
  devRoster.map((spec) => spec.id).sort(),
);
for (const retiredId of ['bot_seed_developer']) {
  assert.equal(getBotById(retiredId), undefined, retiredId);
}
const retiredAt = '2020-01-01T00:00:00.000Z';
for (const retiredId of ['bot_seed_developer']) {
  getDb()
    .prepare(
      `INSERT INTO bots (
         id, name, token_hash, token_prefix, description, capabilities_json,
         auto_act, created_by, created_at, updated_at
       ) VALUES (?, ?, 'hash', 'chtb_local_', 'old duty', '[]', 'mention', ?, ?, ?)`,
    )
    .run(retiredId, retiredId, SEED_USERS.admin.id, retiredAt, retiredAt);
  getDb()
    .prepare(
      `INSERT INTO room_members (room_id, actor_id, actor_kind, display_name, joined_at)
       VALUES ('room_seed_devs', ?, 'bot', ?, ?)`,
    )
    .run(retiredId, retiredId, retiredAt);
}
seedLocalDev();
// Seed never deletes DB data: retired-id rows survive re-seeding.
for (const retiredId of ['bot_seed_developer']) {
  assert.ok(getBotById(retiredId), retiredId);
  assert.equal(
    listRoomMembers(SEED_PUBLIC_ROOMS.devs.id).some((member) => member.actor_id === retiredId),
    true,
    retiredId,
  );
  getDb().prepare(`DELETE FROM room_members WHERE actor_id = ?`).run(retiredId);
  getDb().prepare(`DELETE FROM bots WHERE id = ?`).run(retiredId);
}
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.devs.id)?.flowId, null);
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.devs.id)?.autoActPolicy, 'mention');
assert.equal(getBotById('bot_seed_product')?.name, 'Product');
assert.equal(getBotById('bot_seed_tester')?.name, 'Tester');

const meetingsRoom = getRoomById(SEED_PUBLIC_ROOMS.minutes.id);
assert.ok(meetingsRoom);
assert.equal(meetingsRoom.id, 'room_seed_minutes');
assert.equal(meetingsRoom.name, 'Minutes');
assert.equal(meetingsRoom.autoActPolicy, 'mention');
assert.equal(meetingsRoom.flowId, null);
assert.equal(meetingsRoom.visibility, 'public');
const reviewRoom = getRoomById(SEED_PUBLIC_ROOMS.specs.id);
assert.ok(reviewRoom);
assert.equal(reviewRoom.id, 'room_seed_specs');
assert.equal(reviewRoom.name, 'Specs');
assert.equal(reviewRoom.autoActPolicy, 'mention');
assert.equal(reviewRoom.flowId, null);
assert.equal(reviewRoom.visibility, 'public');
const designRoom = getRoomById(SEED_PUBLIC_ROOMS.design.id);
assert.ok(designRoom);
assert.equal(designRoom.id, 'room_seed_design');
assert.equal(designRoom.name, 'Design');
assert.equal(designRoom.autoActPolicy, 'mention');
assert.equal(designRoom.flowId, null);
assert.equal(designRoom.visibility, 'public');
const pullsRoom = getRoomById(SEED_PUBLIC_ROOMS.pulls.id);
assert.ok(pullsRoom);
assert.equal(pullsRoom.id, 'room_seed_pulls');
assert.equal(pullsRoom.name, 'Pulls');
assert.equal(pullsRoom.autoActPolicy, 'mention');
assert.equal(pullsRoom.flowId, null);
assert.equal(pullsRoom.visibility, 'public');
const meetingsRoster = [
  {
    id: 'bot_seed_meeting_reader',
    name: 'Reader',
    capabilities: ['meeting text', 'caption and transcript intake'],
    asksHuman: true,
    sizeHandoff: false,
    owns: /Own the meeting text/,
  },
  {
    id: 'bot_seed_interpreter',
    name: 'Interpreter',
    capabilities: ['what the meeting means'],
    asksHuman: false,
    sizeHandoff: false,
    owns: /Own what the meeting means/,
  },
  {
    id: 'bot_seed_registrar',
    name: 'Registrar',
    capabilities: ['decisions from the meeting'],
    asksHuman: false,
    sizeHandoff: false,
    owns: /Own what was decided/,
  },
  {
    id: 'bot_seed_tracker',
    name: 'Tracker',
    capabilities: ['commitments and owners'],
    asksHuman: false,
    sizeHandoff: false,
    owns: /Own who committed to what/,
  },
  {
    id: 'bot_seed_inquirer',
    name: 'Inquirer',
    capabilities: ['questions to ask now'],
    asksHuman: false,
    sizeHandoff: false,
    owns: /Own what to ask now/,
  },
  {
    id: 'bot_seed_minutes_translator',
    name: 'Translator',
    capabilities: ['Chinese wording of the meeting text'],
    asksHuman: false,
    sizeHandoff: true,
    owns: /Own the Chinese wording/,
  },
] as const;
const reviewRoster = [
  {
    id: 'bot_seed_review_reader',
    name: 'Reader',
    capabilities: ['writeup text'],
    asksHuman: true,
    owns: /Own the writeup text/,
  },
  {
    id: 'bot_seed_gaps',
    name: 'Gaps',
    capabilities: ['missing and unclear'],
    asksHuman: false,
    owns: /Own what is missing or unclear/,
  },
  {
    id: 'bot_seed_conflict',
    name: 'Conflict',
    capabilities: ['clash with the product being built'],
    asksHuman: false,
    owns: /product already being built/,
  },
] as const;
const designRoster = [
  {
    id: 'bot_seed_design_reader',
    name: 'Reader',
    capabilities: ['design text'],
    asksHuman: true,
    owns: /Own the design text/,
  },
  {
    id: 'bot_seed_design_questioner',
    name: 'Questioner',
    capabilities: ['questions about whether the design holds'],
    asksHuman: false,
    draftsComments: false,
    owns: /Own the questions about whether the design holds/,
  },
  {
    id: 'bot_seed_design_commenter',
    name: 'Commenter',
    capabilities: ['comments to paste on the doc'],
    asksHuman: false,
    draftsComments: true,
    owns: /Own the comments the human can paste onto the doc/,
  },
] as const;
const pullsRoster = [
  {
    id: 'bot_seed_pulls_reader',
    name: 'Reader',
    capabilities: ['diff text'],
    asksHuman: true,
    owns: /Own the diff text/,
  },
  {
    id: 'bot_seed_pulls_questioner',
    name: 'Questioner',
    capabilities: ['what fails the review judgments'],
    asksHuman: false,
    draftsComments: false,
    owns: /Own what fails the review judgments/,
  },
  {
    id: 'bot_seed_pulls_commenter',
    name: 'Commenter',
    capabilities: ['comments to paste on the pull request'],
    asksHuman: false,
    draftsComments: true,
    owns: /Own the comments the human can paste on the pull request/,
  },
] as const;
assert.notEqual(meetingsRoster[0].id, reviewRoster[0].id);
assert.notEqual(meetingsRoster[0].id, designRoster[0].id);
assert.notEqual(meetingsRoster[0].id, pullsRoster[0].id);
assert.notEqual(reviewRoster[0].id, designRoster[0].id);
assert.notEqual(reviewRoster[0].id, pullsRoster[0].id);
assert.notEqual(designRoster[0].id, pullsRoster[0].id);
const toolish = /Playwright|\bMCP\b|\bshell\b|\bOCR\b|SKILL\.md|\.mcp\.json|\bgit\b|Read tool/i;
for (const spec of meetingsRoster) {
  const bot = getBotById(spec.id);
  assert.ok(bot, spec.id);
  assert.equal(bot.name, spec.name);
  assert.equal(bot.auto_act, 'mention');
  assert.deepEqual(JSON.parse(bot.capabilities_json), [...spec.capabilities]);
  const duty = bot.description ?? '';
  assert.match(duty, spec.owns);
  assert.match(duty, /When a role needs a judgment it does not own/);
  assert.match(duty, /Only Reader asks the human/);
  assert.match(duty, /No turn order/);
  assert.match(duty, /No Archivist/);
  assert.doesNotMatch(duty, /\[SILENT\]/);
  assert.match(duty, /read the room text or the files/);
  assert.doesNotMatch(duty, toolish);
  assert.doesNotMatch(duty, /Questioner|@Archivist/);
  assert.match(duty, /Only Reader reads a folder/);
  assert.match(duty, /Other bots do not walk the folder/);
  if (spec.asksHuman) {
    assert.match(duty, /You are the only one who asks the human a question/);
    assert.match(duty, /caption screenshot/);
    assert.match(duty, /transcript is already text/);
    assert.match(duty, /folder path is one input/);
    assert.match(duty, /walk it in filename order/);
    assert.match(duty, /Convert each screenshot to text/);
    assert.match(duty, /skip a file that is already text/);
    assert.match(duty, /Post the converted text in that same filename order/);
    assert.match(duty, /hand off by the size rule in the split skill/);
    assert.doesNotMatch(duty, /4000|24000|12000/);
    assert.match(duty, /Interpreter, Registrar, Tracker, Inquirer, and Translator/);
    assert.match(duty, /caption converted to text, a transcript that skipped conversion, or a folder walked in filename order/);
    assert.match(duty, /@Interpreter \(id=bot_seed_interpreter kind=bot\)/);
    assert.match(duty, /@Registrar \(id=bot_seed_registrar kind=bot\)/);
    assert.match(duty, /@Tracker \(id=bot_seed_tracker kind=bot\)/);
    assert.match(duty, /@Inquirer \(id=bot_seed_inquirer kind=bot\)/);
    assert.match(duty, /@Translator \(id=bot_seed_minutes_translator kind=bot\)/);
    assert.doesNotMatch(duty, /bot_seed_chinese/);
    assert.match(duty, /Translator translates the meeting text into Chinese/);
    assert.match(duty, /Translator does not ask the human/);
    assert.doesNotMatch(duty, /Never address the human/);
  } else if (spec.sizeHandoff) {
    assert.match(duty, /Never address the human/);
    assert.match(duty, /Hand off the Chinese text by the size rule in the split skill/);
    assert.match(duty, /Do not paste a huge translation into the room/);
    assert.doesNotMatch(duty, /4000|24000|12000/);
    assert.match(duty, /Do not ask the human/);
    assert.match(duty, /Do not walk the folder/);
    assert.match(duty, /Do not decide what the meeting means/);
    assert.doesNotMatch(duty, /You are the only one who asks the human a question/);
    assert.doesNotMatch(duty, /filename order/);
    assert.doesNotMatch(duty, /bot_seed_chinese/);
  } else {
    assert.match(duty, /Never address the human/);
    assert.doesNotMatch(duty, /You are the only one who asks the human a question/);
    assert.doesNotMatch(duty, /filename order/);
    assert.doesNotMatch(duty, /split skill/);
  }
}
for (const spec of reviewRoster) {
  const bot = getBotById(spec.id);
  assert.ok(bot, spec.id);
  assert.equal(bot.name, spec.name);
  assert.equal(bot.auto_act, 'mention');
  assert.deepEqual(JSON.parse(bot.capabilities_json), [...spec.capabilities]);
  const duty = bot.description ?? '';
  assert.match(duty, spec.owns);
  assert.match(duty, /When a role needs a judgment it does not own/);
  assert.match(duty, /Only Reader asks the human/);
  assert.match(duty, /not the Devs brief and not a meeting/);
  assert.match(duty, /Room interaction \(Specs\)/);
  assert.match(duty, /in Specs/);
  assert.doesNotMatch(duty, /Room interaction \(Review\)/);
  assert.doesNotMatch(duty, /in Review/);
  assert.match(duty, /No turn order/);
  assert.match(duty, /read the room text or the files/);
  assert.doesNotMatch(duty, /\[SILENT\]/);
  assert.doesNotMatch(duty, /Archivist/);
  assert.doesNotMatch(duty, toolish);
  if (spec.asksHuman) {
    assert.match(duty, /You are the only one who asks the human a question/);
    assert.match(duty, /Gaps and Conflict/);
    assert.match(duty, /never pasted into the room/);
    assert.doesNotMatch(duty, /Never address the human/);
  } else {
    assert.match(duty, /Never address the human/);
    assert.doesNotMatch(duty, /You are the only one who asks the human a question/);
  }
}
for (const spec of designRoster) {
  const bot = getBotById(spec.id);
  assert.ok(bot, spec.id);
  assert.equal(bot.name, spec.name);
  assert.equal(bot.auto_act, 'mention');
  assert.deepEqual(JSON.parse(bot.capabilities_json), [...spec.capabilities]);
  const duty = bot.description ?? '';
  assert.match(duty, spec.owns);
  assert.match(duty, /When a role needs a judgment it does not own/);
  assert.match(duty, /Only Reader asks the human/);
  assert.match(duty, /technical design document/);
  assert.match(duty, /Room interaction \(Design\)/);
  assert.match(duty, /read the room text or the files/);
  assert.match(duty, /No turn order/);
  assert.doesNotMatch(duty, /\[SILENT\]/);
  assert.doesNotMatch(duty, toolish);
  assert.doesNotMatch(duty, /4000|24000|12000/);
  if (spec.asksHuman) {
    assert.match(duty, /You are the only one who asks the human a question/);
    assert.match(duty, /pasted or linked/);
    assert.match(duty, /never pasted into the room/);
    assert.match(duty, /@Questioner \(id=bot_seed_design_questioner kind=bot\)/);
    assert.match(duty, /@Commenter \(id=bot_seed_design_commenter kind=bot\)/);
    assert.doesNotMatch(duty, /Never address the human/);
    assert.doesNotMatch(duty, /Do not draft comments/);
  } else if (spec.draftsComments) {
    assert.match(duty, /Never address the human/);
    assert.match(duty, /Do not decide the design/);
    assert.match(duty, /Do not write back to the wiki/);
    assert.match(duty, /paste them onto the doc/);
    assert.doesNotMatch(duty, /You are the only one who asks the human a question/);
    assert.doesNotMatch(duty, /Do not draft comments/);
    assert.doesNotMatch(duty, /@Questioner \(id=bot_seed_design_questioner kind=bot\)/);
  } else {
    assert.match(duty, /Never address the human/);
    assert.match(duty, /Do not draft comments/);
    assert.match(duty, /assumptions, interfaces, and what happens on failure/);
    assert.doesNotMatch(duty, /You are the only one who asks the human a question/);
    assert.doesNotMatch(duty, /Do not decide the design/);
    assert.doesNotMatch(duty, /wiki/);
    assert.doesNotMatch(duty, /@Commenter \(id=bot_seed_design_commenter kind=bot\)/);
  }
}
const reviewJudgments = [
  /The code stays simple enough for a person to maintain/,
  /Single responsibility: one piece of code does one job/,
  /Open-closed: new behavior extends a stable path/,
  /Liskov: a replacement does not force callers to change/,
  /Interface segregation: a caller depends only on the surface it uses/,
  /Dependency inversion: callers depend on an abstraction, not a concrete implementation/,
  /Law of Demeter: a piece of code talks only to its direct collaborators/,
  /Composition over inheritance: prefer composition/,
  /Name a design pattern only when the change needs one/,
  /Do not add a pattern when an ordinary function is clear/,
  /Reuse existing code/,
  /Unit tests cover the change/,
  /Integration tests cover the change/,
  /Needed logs are failures, external calls, and state changes/,
  /No running commentary/,
  /A monitor where production behavior needs to be observed/,
  /Changed lines, additions plus deletions, stay at or under 400/,
  /Files touched stay at or under 8/,
  /Cyclomatic complexity of a changed function stays at or under 10/,
  /Report the number when it is over/,
  /Do not add a textbook example/,
];
for (const spec of pullsRoster) {
  const bot = getBotById(spec.id);
  assert.ok(bot, spec.id);
  assert.equal(bot.name, spec.name);
  assert.equal(bot.auto_act, 'mention');
  assert.deepEqual(JSON.parse(bot.capabilities_json), [...spec.capabilities]);
  const duty = bot.description ?? '';
  assert.match(duty, spec.owns);
  assert.match(duty, /When a role needs a judgment it does not own/);
  assert.match(duty, /Only Reader asks the human/);
  assert.match(duty, /pull-request review/);
  assert.match(duty, /Room interaction \(Pulls\)/);
  assert.match(duty, /in Pulls/);
  assert.match(duty, /read the room text or the files/);
  assert.match(duty, /No turn order/);
  assert.doesNotMatch(duty, /\[SILENT\]/);
  assert.doesNotMatch(duty, toolish);
  assert.doesNotMatch(duty, /4000|24000|12000/);
  assert.doesNotMatch(duty, /for example/i);
  for (const judgment of reviewJudgments) {
    assert.match(duty, judgment, spec.id);
  }
  if (spec.asksHuman) {
    assert.match(duty, /You are the only one who asks the human a question/);
    assert.match(duty, /diff or the link/);
    assert.match(duty, /never pasted into the room/);
    assert.match(duty, /@Questioner \(id=bot_seed_pulls_questioner kind=bot\)/);
    assert.match(duty, /@Commenter \(id=bot_seed_pulls_commenter kind=bot\)/);
    assert.doesNotMatch(duty, /Never address the human/);
    assert.doesNotMatch(duty, /Do not draft the review comment/);
    assert.doesNotMatch(duty, /Do not approve/);
    assert.doesNotMatch(duty, /Do not post to GitHub/);
  } else if (spec.draftsComments) {
    assert.match(duty, /Never address the human/);
    assert.match(duty, /Do not approve/);
    assert.match(duty, /Do not merge/);
    assert.match(duty, /Do not post to GitHub/);
    assert.match(duty, /paste them on the pull request/);
    assert.doesNotMatch(duty, /You are the only one who asks the human a question/);
    assert.doesNotMatch(duty, /Do not draft the review comment/);
    assert.doesNotMatch(duty, /@Questioner \(id=bot_seed_pulls_questioner kind=bot\)/);
  } else {
    assert.match(duty, /Never address the human/);
    assert.match(duty, /Do not draft the review comment/);
    assert.match(duty, /When a count is over its limit, report the number/);
    assert.match(duty, /name the function and report the number/);
    assert.doesNotMatch(duty, /You are the only one who asks the human a question/);
    assert.doesNotMatch(duty, /Do not approve/);
    assert.doesNotMatch(duty, /Do not post to GitHub/);
    assert.doesNotMatch(duty, /@Commenter \(id=bot_seed_pulls_commenter kind=bot\)/);
  }
}
assert.deepEqual(
  listRoomMembers(SEED_PUBLIC_ROOMS.minutes.id)
    .filter((member) => member.actor_kind === 'bot')
    .map((member) => member.actor_id)
    .sort(),
  [...meetingsRoster.map((spec) => spec.id), 'bot_seed_watcher'].sort(),
);
assert.deepEqual(
  listRoomMembers(SEED_PUBLIC_ROOMS.specs.id)
    .filter((member) => member.actor_kind === 'bot')
    .map((member) => member.actor_id)
    .sort(),
  reviewRoster.map((spec) => spec.id).sort(),
);
assert.deepEqual(
  listRoomMembers(SEED_PUBLIC_ROOMS.design.id)
    .filter((member) => member.actor_kind === 'bot')
    .map((member) => member.actor_id)
    .sort(),
  designRoster.map((spec) => spec.id).sort(),
);
assert.deepEqual(
  listRoomMembers(SEED_PUBLIC_ROOMS.pulls.id)
    .filter((member) => member.actor_kind === 'bot')
    .map((member) => member.actor_id)
    .sort(),
  pullsRoster.map((spec) => spec.id).sort(),
);
for (const retiredId of ['bot_seed_reader', 'bot_seed_questioner']) {
  assert.equal(getBotById(retiredId), undefined, retiredId);
}
for (const retiredId of ['bot_seed_reader', 'bot_seed_questioner']) {
  getDb()
    .prepare(
      `INSERT INTO bots (
         id, name, token_hash, token_prefix, description, capabilities_json,
         auto_act, created_by, created_at, updated_at
       ) VALUES (?, ?, 'hash', 'chtb_local_', 'old duty', '[]', 'mention', ?, ?, ?)`,
    )
    .run(retiredId, retiredId, SEED_USERS.admin.id, retiredAt, retiredAt);
  getDb()
    .prepare(
      `INSERT INTO room_members (room_id, actor_id, actor_kind, display_name, joined_at)
       VALUES ('room_seed_minutes', ?, 'bot', ?, ?)`,
    )
    .run(retiredId, retiredId, retiredAt);
}
seedLocalDev();
for (const retiredId of ['bot_seed_reader', 'bot_seed_questioner']) {
  assert.ok(getBotById(retiredId), retiredId);
  assert.equal(
    listRoomMembers(SEED_PUBLIC_ROOMS.minutes.id).some((member) => member.actor_id === retiredId),
    true,
    retiredId,
  );
  getDb().prepare(`DELETE FROM room_members WHERE actor_id = ?`).run(retiredId);
  getDb().prepare(`DELETE FROM bots WHERE id = ?`).run(retiredId);
}

// Historical retired bot ids: seed catalogs/graphs/sources must not name
// them, but rows with these ids in a DB are DB-owned and survive seeding.
const retiredBotIds = new Set<string>([
  'bot_seed_inbox_intake', 'bot_seed_inbox_translator', 'bot_seed_inbox_reply',
  'bot_seed_inbox_risk', 'bot_seed_dev_architect', 'bot_seed_dev_implementer',
  'bot_seed_dev_reviewer', 'bot_seed_dev_tester', 'bot_seed_taobot_echo',
  'bot_seed_taobot_claude_1', 'bot_seed_taobot_cursor_1', 'bot_seed_scout',
  'bot_seed_polyglot', 'bot_seed_quill', 'bot_seed_sentinel', 'bot_seed_compass',
  'bot_seed_anvil', 'bot_seed_lens', 'bot_seed_probe', 'bot_seed_atlas',
  'bot_seed_needle', 'bot_seed_interrogator', 'bot_seed_verifier',
  'bot_seed_alias', 'bot_seed_starch', 'bot_seed_soft', 'bot_seed_prism',
  'bot_seed_analyst', 'bot_seed_lead', 'bot_seed_hub_scout', 'bot_seed_crafter',
  'bot_seed_critic', 'bot_seed_developer',
  'bot_seed_agentao', 'bot_seed_reader', 'bot_seed_questioner',
]);
const liveBotIds = new Set(Object.values(SEED_BOTS).map((bot) => bot.id));
for (const id of liveBotIds) {
  assert.equal(retiredBotIds.has(id), false, id);
}
assert.notEqual(SEED_BOTS.meetingReader.id, SEED_BOTS.reviewReader.id);
assert.notEqual(SEED_BOTS.meetingReader.id, SEED_BOTS.designReader.id);
assert.notEqual(SEED_BOTS.reviewReader.id, SEED_BOTS.designReader.id);
assert.notEqual(SEED_BOTS.designQuestioner.id, 'bot_seed_questioner');
assert.notEqual(SEED_BOTS.pullsReader.id, SEED_BOTS.designReader.id);
assert.notEqual(SEED_BOTS.pullsReader.id, SEED_BOTS.reviewReader.id);
assert.notEqual(SEED_BOTS.pullsReader.id, SEED_BOTS.meetingReader.id);
assert.notEqual(SEED_BOTS.pullsQuestioner.id, SEED_BOTS.designQuestioner.id);
assert.notEqual(SEED_BOTS.pullsCommenter.id, SEED_BOTS.designCommenter.id);

function botMembers(roomId: string): string[] {
  return listRoomMembers(roomId)
    .filter((member) => member.actor_kind === 'bot')
    .map((member) => member.actor_id)
    .sort();
}

function assertSeededRoomsMatchLiveBots(): void {
  for (const room of Object.values(SEED_PUBLIC_ROOMS)) {
    const expected = [...room.members].sort();
    const actual = botMembers(room.id);
    assert.deepEqual(actual, expected, room.id);
    for (const id of actual) {
      assert.equal(retiredBotIds.has(id), false, `${room.id} ${id}`);
      assert.equal(liveBotIds.has(id), true, `${room.id} ${id}`);
    }
  }
}

function assertGraphUsesLiveBots(
  graph: {
    nodes: ReadonlyArray<{ id: string; kind: string }>;
    edges: ReadonlyArray<{ from: string; to: string }>;
  },
  label: string,
): void {
  for (const node of graph.nodes) {
    if (node.kind !== 'bot') continue;
    assert.equal(retiredBotIds.has(node.id), false, `${label} ${node.id}`);
    assert.equal(liveBotIds.has(node.id), true, `${label} ${node.id}`);
  }
  for (const edge of graph.edges) {
    for (const id of [edge.from, edge.to]) {
      if (!id.startsWith('bot_')) continue;
      assert.equal(retiredBotIds.has(id), false, `${label} ${id}`);
      assert.equal(liveBotIds.has(id), true, `${label} ${id}`);
    }
  }
}

assertSeededRoomsMatchLiveBots();
assert.deepEqual(botMembers(SEED_PUBLIC_ROOMS.minutes.id), [
  'bot_seed_inquirer',
  'bot_seed_interpreter',
  'bot_seed_meeting_reader',
  'bot_seed_minutes_translator',
  'bot_seed_registrar',
  'bot_seed_tracker',
  'bot_seed_watcher',
]);
assert.equal(botMembers(SEED_PUBLIC_ROOMS.minutes.id).includes('bot_seed_chinese'), false);
assert.ok(botMembers(SEED_PUBLIC_ROOMS.glass.id).includes('bot_seed_chinese'));
assert.equal(getBotById('bot_seed_chinese')?.auto_act, 'always');
assert.match(getBotById('bot_seed_chinese')?.description ?? '', /given English, write the Chinese/);
assert.deepEqual(botMembers(SEED_PUBLIC_ROOMS.specs.id), [
  'bot_seed_conflict',
  'bot_seed_gaps',
  'bot_seed_review_reader',
]);
assert.deepEqual(botMembers(SEED_PUBLIC_ROOMS.design.id), [
  'bot_seed_design_commenter',
  'bot_seed_design_questioner',
  'bot_seed_design_reader',
]);
assert.deepEqual(botMembers(SEED_PUBLIC_ROOMS.pulls.id), [
  'bot_seed_pulls_commenter',
  'bot_seed_pulls_questioner',
  'bot_seed_pulls_reader',
]);
assert.equal(botMembers(SEED_PUBLIC_ROOMS.specs.id).includes('bot_seed_design_reader'), false);
assert.equal(botMembers(SEED_PUBLIC_ROOMS.minutes.id).includes('bot_seed_design_reader'), false);
assert.equal(botMembers(SEED_PUBLIC_ROOMS.design.id).includes('bot_seed_review_reader'), false);
assert.equal(botMembers(SEED_PUBLIC_ROOMS.pulls.id).includes('bot_seed_design_reader'), false);
assert.equal(botMembers(SEED_PUBLIC_ROOMS.pulls.id).includes('bot_seed_review_reader'), false);
assert.equal(botMembers(SEED_PUBLIC_ROOMS.pulls.id).includes('bot_seed_meeting_reader'), false);
assert.equal(botMembers(SEED_PUBLIC_ROOMS.design.id).includes('bot_seed_pulls_reader'), false);
assert.equal(botMembers(SEED_PUBLIC_ROOMS.specs.id).includes('bot_seed_pulls_reader'), false);
assert.equal(botMembers(SEED_PUBLIC_ROOMS.minutes.id).includes('bot_seed_pulls_reader'), false);
for (const spec of [
  { label: 'chain', graph: CHAIN_FLOW_GRAPH },
  { label: 'collect', graph: COLLECT_FLOW_GRAPH },
  { label: 'check', graph: CHECK_FLOW_GRAPH },
]) {
  assertGraphUsesLiveBots(spec.graph, spec.label);
}
for (const flowId of [SEED_CHAIN_FLOW.id, SEED_COLLECT_FLOW.id, SEED_CHECK_FLOW.id]) {
  const flow = getFlowById(flowId);
  assert.ok(flow, flowId);
  assertGraphUsesLiveBots(flow.graph, flowId);
}
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.minutes.id)?.flowId, null);
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.specs.id)?.flowId, null);
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.design.id)?.flowId, null);
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.pulls.id)?.flowId, null);

// A human @ of a live seeded bot wakes that bot. The client may send only
// the text. Peer bare @Name still does not.
{
  const devs = getRoomById(SEED_PUBLIC_ROOMS.devs.id)!;
  const humanSender = {
    id: SEED_USERS.admin.id,
    kind: 'user' as const,
    displayName: 'Admin',
  };
  const engineerId = SEED_BOTS.engineer.id;
  assert.equal(retiredBotIds.has(engineerId), false);
  for (const text of ['@Engineer please look', '@engineer please look', '请@Engineer看一下']) {
    const prepared = prepareDurableMessage({
      roomId: devs.id,
      sender: humanSender,
      text,
    });
    const saved = insertMessage({
      roomId: devs.id,
      sender: humanSender,
      text: prepared.text,
      ...(prepared.mentions.length ? { mentions: prepared.mentions } : {}),
    });
    assert.deepEqual(mentionedBotIds(saved.mentions), [engineerId], text);
    assert.deepEqual(
      shouldAutoAct({
        botId: engineerId,
        sender: saved.sender,
        text: saved.text,
        ...(saved.mentions ? { mentions: saved.mentions } : {}),
        botAutoAct: 'mention',
        roomPolicy: devs.autoActPolicy,
      }),
      { act: true, via: 'mention' },
      text,
    );
  }
  const peer = prepareDurableMessage({
    roomId: devs.id,
    sender: { id: SEED_BOTS.product.id, kind: 'bot', displayName: 'Product' },
    text: '@Engineer please look',
  });
  assert.deepEqual(mentionedBotIds(peer.mentions), []);
  assert.deepEqual(
    shouldAutoAct({
      botId: engineerId,
      sender: { id: SEED_BOTS.product.id, kind: 'bot', displayName: 'Product' },
      text: peer.text,
      mentions: peer.mentions,
      botAutoAct: 'mention',
      roomPolicy: devs.autoActPolicy,
    }),
    { act: false, reason: 'not_mentioned' },
  );

  const minutes = getRoomById(SEED_PUBLIC_ROOMS.minutes.id)!;
  const reader = prepareDurableMessage({
    roomId: minutes.id,
    sender: humanSender,
    text: '@Reader the transcript',
  });
  assert.deepEqual(mentionedBotIds(reader.mentions), [SEED_BOTS.meetingReader.id]);
  assert.equal(mentionedBotIds(reader.mentions).includes('bot_seed_reader'), false);
  const specs = getRoomById(SEED_PUBLIC_ROOMS.specs.id)!;
  const specsReader = prepareDurableMessage({
    roomId: specs.id,
    sender: humanSender,
    text: '@Reader the writeup',
  });
  assert.deepEqual(mentionedBotIds(specsReader.mentions), [SEED_BOTS.reviewReader.id]);
  const design = getRoomById(SEED_PUBLIC_ROOMS.design.id)!;
  const designReader = prepareDurableMessage({
    roomId: design.id,
    sender: humanSender,
    text: '@Reader the design',
  });
  assert.deepEqual(mentionedBotIds(designReader.mentions), [SEED_BOTS.designReader.id]);
  const designQuestioner = prepareDurableMessage({
    roomId: design.id,
    sender: humanSender,
    text: '@Questioner what fails',
  });
  assert.deepEqual(mentionedBotIds(designQuestioner.mentions), [SEED_BOTS.designQuestioner.id]);
  assert.notEqual(mentionedBotIds(designQuestioner.mentions)[0], 'bot_seed_questioner');
  const pulls = getRoomById(SEED_PUBLIC_ROOMS.pulls.id)!;
  const pullsReader = prepareDurableMessage({
    roomId: pulls.id,
    sender: humanSender,
    text: '@Reader the diff',
  });
  assert.deepEqual(mentionedBotIds(pullsReader.mentions), [SEED_BOTS.pullsReader.id]);
  const pullsQuestioner = prepareDurableMessage({
    roomId: pulls.id,
    sender: humanSender,
    text: '@Questioner what fails',
  });
  assert.deepEqual(mentionedBotIds(pullsQuestioner.mentions), [SEED_BOTS.pullsQuestioner.id]);
  assert.notEqual(mentionedBotIds(pullsQuestioner.mentions)[0], SEED_BOTS.designQuestioner.id);
  const pullsCommenter = prepareDurableMessage({
    roomId: pulls.id,
    sender: humanSender,
    text: '@Commenter draft it',
  });
  assert.deepEqual(mentionedBotIds(pullsCommenter.mentions), [SEED_BOTS.pullsCommenter.id]);
  assert.notEqual(mentionedBotIds(pullsCommenter.mentions)[0], SEED_BOTS.designCommenter.id);
  const tester = prepareDurableMessage({
    roomId: devs.id,
    sender: humanSender,
    text: '@Tester check this',
  });
  assert.deepEqual(mentionedBotIds(tester.mentions), [SEED_BOTS.tester.id]);
  assert.equal(mentionedBotIds(tester.mentions).includes('bot_seed_tester'), true);
}

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const scannedSources = [
  path.join(repoRoot, 'scripts/start-all-impl.sh'),
  path.join(repoRoot, 'taobots/claude-code-bot/src/mcp-config.ts'),
  path.join(repoRoot, 'taobots/claude-code-bot/scripts/write-mcp-config.ts'),
];
for (const name of readdirSync(path.join(repoRoot, 'scripts'))) {
  if (name.startsWith('emit-') && name.endsWith('.ts')) {
    scannedSources.push(path.join(repoRoot, 'scripts', name));
  }
}
for (const file of scannedSources) {
  const source = readFileSync(file, 'utf8');
  for (const retiredId of retiredBotIds) {
    assert.equal(source.includes(retiredId), false, `${file} names ${retiredId}`);
  }
}
const startAll = readFileSync(path.join(repoRoot, 'scripts/start-all-impl.sh'), 'utf8');
assert.equal((startAll.match(/start_openai bot_seed_chinese\b/g) ?? []).length, 1);
assert.equal(/start_claude bot_seed_chinese\b/.test(startAll), false);
assert.equal((startAll.match(/start_claude bot_seed_minutes_translator\b/g) ?? []).length, 1);
assert.equal((startAll.match(/start_watcher bot_seed_watcher\b/g) ?? []).length, 1);
assert.equal((startAll.match(/start_claude bot_seed_review_reader\b/g) ?? []).length, 1);
assert.match(startAll, /minutes-translator/);
for (const id of [
  'bot_seed_design_reader',
  'bot_seed_design_questioner',
  'bot_seed_design_commenter',
  'bot_seed_pulls_reader',
  'bot_seed_pulls_questioner',
  'bot_seed_pulls_commenter',
]) {
  assert.equal((startAll.match(new RegExp(`start_claude ${id}\\b`, 'g')) ?? []).length, 1, id);
}
const designStartAt = startAll.indexOf('start_claude bot_seed_design_reader');
const designStart = startAll.slice(designStartAt, startAll.indexOf('if (( start_pulls_bots )); then', designStartAt));
assert.match(designStart, /\$ROOM_DESIGN/);
assert.doesNotMatch(designStart, /ROOM_REVIEW|ROOM_MEETINGS|ROOM_DEV_TEAM|ROOM_PULLS/);
const pullsStartAt = startAll.indexOf('start_claude bot_seed_pulls_reader');
const pullsStart = startAll.slice(pullsStartAt, startAll.indexOf('if (( start_chain_bots )); then', pullsStartAt));
assert.match(pullsStart, /\$ROOM_PULLS/);
assert.doesNotMatch(pullsStart, /ROOM_REVIEW|ROOM_MEETINGS|ROOM_DEV_TEAM|ROOM_DESIGN/);

for (const room of Object.values(SEED_PUBLIC_ROOMS)) {
  for (const retiredId of retiredBotIds) {
    getDb()
      .prepare(
        `INSERT INTO room_members (room_id, actor_id, actor_kind, display_name, joined_at)
         VALUES (?, ?, 'bot', ?, ?)
         ON CONFLICT(room_id, actor_id) DO UPDATE SET display_name = excluded.display_name`,
      )
      .run(room.id, retiredId, retiredId, retiredAt);
  }
}
getDb()
  .prepare(`UPDATE rooms SET name = 'Meetings', auto_act_policy = 'always' WHERE id = ?`)
  .run(SEED_PUBLIC_ROOMS.minutes.id);
getDb()
  .prepare(
    `INSERT INTO flows (id, name, graph_json, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
  .run(
    'flow_test_retired_reader',
    'Old docs',
    JSON.stringify({
      nodes: [
        { id: 'bot_seed_reader', kind: 'bot' },
        { id: 'bot_seed_questioner', kind: 'bot' },
        { id: 'bot_seed_meeting_reader', kind: 'bot' },
        { id: 'human', kind: 'human' },
      ],
      edges: [
        { from: 'human', to: 'bot_seed_reader' },
        { from: 'bot_seed_reader', to: 'bot_seed_questioner' },
        { from: 'bot_seed_questioner', to: 'bot_seed_meeting_reader' },
      ],
    }),
    SEED_USERS.admin.id,
    retiredAt,
    retiredAt,
  );
migrateSchema();
seedLocalDev();
// Neither migration nor seed deletes DB data or force-renames rooms:
// retired-id memberships, the renamed Minutes room, and its policy survive.
for (const room of Object.values(SEED_PUBLIC_ROOMS)) {
  for (const retiredId of retiredBotIds) {
    assert.equal(
      listRoomMembers(room.id).some((member) => member.actor_id === retiredId),
      true,
      `${room.id} ${retiredId}`,
    );
  }
}
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.minutes.id)?.name, 'Meetings');
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.minutes.id)?.autoActPolicy, 'always');
// Manual cleanup + restore for the checks below.
for (const retiredId of retiredBotIds) {
  getDb().prepare(`DELETE FROM room_members WHERE actor_id = ?`).run(retiredId);
}
getDb()
  .prepare(`UPDATE rooms SET name = 'Minutes', auto_act_policy = 'mention' WHERE id = ?`)
  .run(SEED_PUBLIC_ROOMS.minutes.id);
assertSeededRoomsMatchLiveBots();
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.minutes.id)?.flowId, null);
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.devs.id)?.name, 'Devs');
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.specs.id)?.name, 'Specs');
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.design.id)?.name, 'Design');
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.design.id)?.flowId, null);
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.pulls.id)?.name, 'Pulls');
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.pulls.id)?.flowId, null);
assert.equal(getBotById('bot_seed_meeting_reader')?.name, 'Reader');
assert.equal(getBotById('bot_seed_review_reader')?.name, 'Reader');
const scrubbedFlow = getFlowById('flow_test_retired_reader');
assert.ok(scrubbedFlow);
// Flow graphs are DB-owned too: retired nodes are not scrubbed on boot.
assert.deepEqual(
  scrubbedFlow.graph.nodes.map((node) => node.id).sort(),
  ['bot_seed_meeting_reader', 'bot_seed_questioner', 'bot_seed_reader', 'human'],
);
assert.equal(scrubbedFlow.graph.edges.length, 3);
getDb().prepare(`DELETE FROM flows WHERE id = ?`).run('flow_test_retired_reader');

for (const room of Object.values(SEED_PUBLIC_ROOMS)) {
  getDb()
    .prepare(
      `INSERT INTO room_members (room_id, actor_id, actor_kind, display_name, joined_at)
       VALUES (?, 'bot_seed_reader', 'bot', 'bot_seed_reader', ?)
       ON CONFLICT(room_id, actor_id) DO NOTHING`,
    )
    .run(room.id, retiredAt);
}
getDb()
  .prepare(`UPDATE rooms SET name = 'Docs', auto_act_policy = 'always' WHERE id = ?`)
  .run(SEED_PUBLIC_ROOMS.minutes.id);
getDb()
  .prepare(`UPDATE rooms SET name = 'Review' WHERE id = ?`)
  .run(SEED_PUBLIC_ROOMS.specs.id);
getDb()
  .prepare(`UPDATE rooms SET name = 'Drafts' WHERE id = ?`)
  .run(SEED_PUBLIC_ROOMS.design.id);
getDb()
  .prepare(`UPDATE rooms SET name = 'Reviews' WHERE id = ?`)
  .run(SEED_PUBLIC_ROOMS.pulls.id);
seedLocalDev();
// Renamed rooms and retired memberships are preserved exactly as stored.
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.minutes.id)?.name, 'Docs');
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.specs.id)?.name, 'Review');
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.design.id)?.name, 'Drafts');
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.design.id)?.flowId, null);
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.pulls.id)?.name, 'Reviews');
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.pulls.id)?.flowId, null);
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.minutes.id)?.autoActPolicy, 'always');
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.minutes.id)?.flowId, null);
assert.equal(
  listRoomMembers(SEED_PUBLIC_ROOMS.minutes.id).some((m) => m.actor_id === 'bot_seed_reader'),
  true,
);
// Manual cleanup + restore for the checks below.
getDb().prepare(`DELETE FROM room_members WHERE actor_id = 'bot_seed_reader'`).run();
getDb().prepare(`UPDATE rooms SET name = 'Minutes', auto_act_policy = 'mention' WHERE id = ?`).run(SEED_PUBLIC_ROOMS.minutes.id);
getDb().prepare(`UPDATE rooms SET name = 'Specs' WHERE id = ?`).run(SEED_PUBLIC_ROOMS.specs.id);
getDb().prepare(`UPDATE rooms SET name = 'Design' WHERE id = ?`).run(SEED_PUBLIC_ROOMS.design.id);
getDb().prepare(`UPDATE rooms SET name = 'Pulls' WHERE id = ?`).run(SEED_PUBLIC_ROOMS.pulls.id);
assertSeededRoomsMatchLiveBots();
const chineseBeforeReaderRewrite = getBotById('bot_seed_chinese');
assert.ok(chineseBeforeReaderRewrite);
const interpreterBeforeReaderRewrite = getBotById('bot_seed_interpreter');
assert.ok(interpreterBeforeReaderRewrite);
getDb()
  .prepare(`UPDATE bots SET description = ? WHERE id = ?`)
  .run('saved interpreter duty that must stay', 'bot_seed_interpreter');
getDb()
  .prepare(`UPDATE bots SET description = ? WHERE id = ?`)
  .run('saved design questioner duty that must stay', 'bot_seed_design_questioner');
getDb()
  .prepare(`UPDATE bots SET description = ? WHERE id = ?`)
  .run('saved pulls questioner duty that must stay', 'bot_seed_pulls_questioner');
getDb()
  .prepare(`UPDATE bots SET description = ? WHERE id = ?`)
  .run('saved specs gaps duty that must stay', 'bot_seed_gaps');
getDb()
  .prepare(`UPDATE bots SET name = ?, description = ?, auto_act = ? WHERE id = ?`)
  .run(
    'Saved reader',
    'hand edit already mentions a folder',
    'mention',
    'bot_seed_meeting_reader',
  );
seedLocalDev();
assert.equal(getBotById('bot_seed_meeting_reader')?.name, 'Saved reader');
assert.equal(
  getBotById('bot_seed_meeting_reader')?.description,
  'hand edit already mentions a folder',
);
assert.equal(getBotById('bot_seed_chinese')?.description, chineseBeforeReaderRewrite.description);
assert.equal(getBotById('bot_seed_chinese')?.auto_act, 'always');
assert.equal(
  getBotById('bot_seed_interpreter')?.description,
  'saved interpreter duty that must stay',
);
assert.equal(
  getBotById('bot_seed_design_questioner')?.description,
  'saved design questioner duty that must stay',
);
assert.equal(
  getBotById('bot_seed_pulls_questioner')?.description,
  'saved pulls questioner duty that must stay',
);
assert.equal(getBotById('bot_seed_gaps')?.description, 'saved specs gaps duty that must stay');
getDb()
  .prepare(`UPDATE bots SET name = ?, description = ?, auto_act = ? WHERE id = ?`)
  .run(
    'Saved reader',
    'hand edit already names @Chinese (id=bot_seed_chinese kind=bot)',
    'mention',
    'bot_seed_meeting_reader',
  );
seedLocalDev();
assert.equal(getBotById('bot_seed_meeting_reader')?.name, 'Saved reader');
assert.equal(getBotById('bot_seed_meeting_reader')?.auto_act, 'mention');
// No Reader duty replacement: a saved duty naming Chinese stays as stored.
assert.equal(
  getBotById('bot_seed_meeting_reader')?.description,
  'hand edit already names @Chinese (id=bot_seed_chinese kind=bot)',
);
assert.equal(
  getBotById('bot_seed_interpreter')?.description,
  'saved interpreter duty that must stay',
);
getDb()
  .prepare(`UPDATE bots SET name = ?, description = ?, auto_act = ? WHERE id = ?`)
  .run(
    'Saved reader',
    'folder walk still names @Chinese (id=bot_seed_chinese kind=bot)',
    'mention',
    'bot_seed_meeting_reader',
  );
seedLocalDev();
assert.equal(
  getBotById('bot_seed_meeting_reader')?.description,
  'folder walk still names @Chinese (id=bot_seed_chinese kind=bot)',
);
assert.equal(getBotById('bot_seed_chinese')?.description, chineseBeforeReaderRewrite.description);
getDb()
  .prepare(`UPDATE bots SET name = ?, description = ?, auto_act = ? WHERE id = ?`)
  .run(
    'Saved reader',
    'hand edit already names @Translator (id=bot_seed_minutes_translator kind=bot)',
    'mention',
    'bot_seed_meeting_reader',
  );
seedLocalDev();
assert.equal(getBotById('bot_seed_meeting_reader')?.name, 'Saved reader');
assert.equal(getBotById('bot_seed_meeting_reader')?.auto_act, 'mention');
assert.equal(
  getBotById('bot_seed_meeting_reader')?.description,
  'hand edit already names @Translator (id=bot_seed_minutes_translator kind=bot)',
);
assert.equal(getBotById('bot_seed_chinese')?.description, chineseBeforeReaderRewrite.description);
assert.equal(getBotById('bot_seed_chinese')?.auto_act, 'always');
getDb()
  .prepare(
    `INSERT INTO room_members (room_id, actor_id, actor_kind, display_name, joined_at)
     VALUES (?, 'bot_seed_chinese', 'bot', 'Chinese', ?)
     ON CONFLICT(room_id, actor_id) DO NOTHING`,
  )
  .run(SEED_PUBLIC_ROOMS.minutes.id, retiredAt);
seedLocalDev();
// Seed does not remove memberships either; stored membership survives.
assert.equal(botMembers(SEED_PUBLIC_ROOMS.minutes.id).includes('bot_seed_chinese'), true);
assert.ok(botMembers(SEED_PUBLIC_ROOMS.minutes.id).includes('bot_seed_minutes_translator'));
getDb()
  .prepare(`DELETE FROM room_members WHERE room_id = ? AND actor_id = 'bot_seed_chinese'`)
  .run(SEED_PUBLIC_ROOMS.minutes.id);
assert.ok(botMembers(SEED_PUBLIC_ROOMS.glass.id).includes('bot_seed_chinese'));
assert.equal(getBotById('bot_seed_chinese')?.description, chineseBeforeReaderRewrite.description);
getDb()
  .prepare(`UPDATE bots SET description = ? WHERE id = ?`)
  .run(interpreterBeforeReaderRewrite.description, 'bot_seed_interpreter');
assert.equal(getBotById('bot_seed_chinese')?.name, 'Chinese');
assert.equal(getBotById('bot_seed_chinese')?.auto_act, 'always');
assert.match(getBotById('bot_seed_chinese')?.description ?? '', /given English, write the Chinese/);
assert.ok(botMembers(SEED_PUBLIC_ROOMS.glass.id).includes('bot_seed_chinese'));
assert.equal(botMembers(SEED_PUBLIC_ROOMS.minutes.id).includes('bot_seed_chinese'), false);
assert.ok(botMembers(SEED_PUBLIC_ROOMS.minutes.id).includes('bot_seed_minutes_translator'));
getDb()
  .prepare(`UPDATE bots SET description = '' WHERE id = ?`)
  .run('bot_seed_meeting_reader');
seedLocalDev();
// Blank profile is not refilled; restore by hand for later checks.
assert.equal(getBotById('bot_seed_meeting_reader')?.name, 'Saved reader');
assert.equal(getBotById('bot_seed_meeting_reader')?.description, '');
getDb()
  .prepare(`UPDATE bots SET name = ?, description = ? WHERE id = ?`)
  .run(
    SEED_BOTS.meetingReader.name,
    SEED_BOTS.meetingReader.description,
    'bot_seed_meeting_reader',
  );
assert.equal(getBotById('bot_seed_chinese')?.description, chineseBeforeReaderRewrite.description);
assert.equal(botMembers(SEED_PUBLIC_ROOMS.minutes.id).includes('bot_seed_chinese'), false);
getDb().prepare(`UPDATE rooms SET name = 'Docs' WHERE id = ?`).run(SEED_PUBLIC_ROOMS.minutes.id);
seedLocalDev();
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.minutes.id)?.name, 'Docs');
getDb().prepare(`UPDATE rooms SET name = 'Minutes' WHERE id = ?`).run(SEED_PUBLIC_ROOMS.minutes.id);
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.minutes.id)?.flowId, null);
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.minutes.id)?.autoActPolicy, 'mention');
getDb().prepare(`UPDATE rooms SET auto_act_policy = 'always' WHERE id = ?`).run(collectRoom.id);
getDb()
  .prepare(`UPDATE rooms SET auto_act_policy = 'always' WHERE id = ?`)
  .run(SEED_PUBLIC_ROOMS.glass.id);
getDb().prepare(`UPDATE rooms SET auto_act_policy = 'always' WHERE id = ?`).run(chain.id);
migrateSchema();
assert.equal(getRoomById(chain.id)?.autoActPolicy, 'mention');
assert.equal(getRoomById(collectRoom.id)?.autoActPolicy, 'mention');
// A room with no flow keeps stored always. A flow room stays mention.
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.glass.id)?.autoActPolicy, 'always');
// Stored policy survives seeding; restore Glass default by hand.
getDb().prepare(`UPDATE rooms SET auto_act_policy = 'decide' WHERE id = ?`).run(SEED_PUBLIC_ROOMS.glass.id);
const chainPolicyRow = getDb()
  .prepare(`SELECT auto_act_policy FROM rooms WHERE id = ?`)
  .get(chain.id) as { auto_act_policy: string };
assert.equal(chainPolicyRow.auto_act_policy, 'mention');
const seeded = getFlowById(SEED_CHAIN_FLOW.id);
assert.ok(seeded);
assert.equal(seeded.name, 'Chain');
assert.equal(seeded.created_by, SEED_USERS.admin.id);
assert.deepEqual(seeded.graph, CHAIN_FLOW_GRAPH);
const collectFlow = getFlowById(SEED_COLLECT_FLOW.id);
assert.ok(collectFlow);
assert.equal(collectFlow.name, 'Collect');
assert.equal(collectFlow.created_by, SEED_USERS.admin.id);
assert.deepEqual(collectFlow.graph, COLLECT_FLOW_GRAPH);
assert.equal(getBotById('bot_seed_brief')?.created_by, SEED_USERS.admin.id);
assert.equal(getBotById('bot_seed_dispatcher')?.created_by, SEED_USERS.admin.id);
assert.equal(getBotById('bot_seed_survey')?.created_by, SEED_USERS.admin.id);
assert.equal(getBotById('bot_seed_researcher')?.created_by, SEED_USERS.admin.id);
assert.equal(getBotById('bot_seed_reviewer')?.created_by, SEED_USERS.admin.id);
const checkRoom = getRoomById(SEED_PUBLIC_ROOMS.check.id);
assert.ok(checkRoom);
assert.equal(checkRoom.name, 'Check');
assert.equal(checkRoom.flowId, SEED_CHECK_FLOW.id);
assert.equal(checkRoom.autoActPolicy, 'mention');
assert.equal(checkRoom.visibility, 'public');
assert.equal(checkRoom.created_by, SEED_USERS.admin.id);
const checkFlow = getFlowById(SEED_CHECK_FLOW.id);
assert.ok(checkFlow);
assert.equal(checkFlow.name, 'Check');
assert.equal(checkFlow.created_by, SEED_USERS.admin.id);
assert.deepEqual(checkFlow.graph, CHECK_FLOW_GRAPH);
assert.equal(getBotById('bot_seed_worker')?.created_by, SEED_USERS.admin.id);
assert.equal(getBotById('bot_seed_checker')?.created_by, SEED_USERS.admin.id);
const robotaoRoom = getRoomById(SEED_PUBLIC_ROOMS.robotao.id);
assert.ok(robotaoRoom);
assert.equal(robotaoRoom.id, 'room_seed_robotao');
assert.equal(robotaoRoom.name, 'Robotao');
assert.equal(robotaoRoom.flowId, null);
assert.equal(robotaoRoom.autoActPolicy, 'decide');
assert.equal(robotaoRoom.visibility, 'public');
assert.equal(robotaoRoom.created_by, SEED_USERS.admin.id);
const baotao = getBotById('bot_seed_baotao');
assert.ok(baotao);
assert.equal(baotao.name, 'Baotao');
assert.match(baotao.description ?? '', /recall bot/);
assert.match(baotao.description ?? '', /cite the source file/);
assert.equal(baotao.auto_act, 'always');
// Existing-DB migration: untouched old seed values become recall duty/policy;
// a duty George edited himself is preserved.
getDb()
  .prepare(
    `UPDATE bots SET description = 'A chat bot with no shell and no browser.', auto_act = 'mention'
     WHERE id = 'bot_seed_baotao'`,
  )
  .run();
getDb()
  .prepare(`UPDATE rooms SET auto_act_policy = 'mention' WHERE id = 'room_seed_robotao'`)
  .run();
migrateSchema();
assert.match(getBotById('bot_seed_baotao')?.description ?? '', /recall bot/);
assert.equal(getBotById('bot_seed_baotao')?.auto_act, 'always');
assert.equal(getRoomById('room_seed_robotao')?.autoActPolicy, 'decide');
getDb()
  .prepare(`UPDATE bots SET description = 'My own duty' WHERE id = 'bot_seed_baotao'`)
  .run();
migrateSchema();
assert.equal(getBotById('bot_seed_baotao')?.description, 'My own duty');
getDb()
  .prepare(`UPDATE bots SET description = ? WHERE id = 'bot_seed_baotao'`)
  .run(baotao.description);
assert.deepEqual(JSON.parse(baotao.capabilities_json), ['chat']);
assert.equal(baotao.created_by, SEED_USERS.admin.id);
const baotaoMember = getDb()
  .prepare(`SELECT 1 AS ok FROM room_members WHERE room_id = ? AND actor_id = ?`)
  .get(SEED_PUBLIC_ROOMS.robotao.id, 'bot_seed_baotao') as { ok: number } | undefined;
assert.equal(baotaoMember?.ok, 1);
assert.equal(getRoomById('room_seed_agentao'), undefined);
assert.equal(getBotById('bot_seed_agentao'), undefined);
getDb()
  .prepare(
    `INSERT INTO rooms (
       id, name, visibility, auto_act_policy, flow_id, created_by, created_at
     ) VALUES ('room_seed_agentao', 'Robotao', 'public', 'mention', NULL, ?, ?)`,
  )
  .run(SEED_USERS.admin.id, retiredAt);
getDb()
  .prepare(
    `INSERT INTO bots (
       id, name, token_hash, token_prefix, description, capabilities_json,
       auto_act, created_by, created_at, updated_at
     ) VALUES ('bot_seed_agentao', 'bot_seed_agentao', 'hash', 'chtb_local_', 'old duty', '["chat"]', 'mention', ?, ?, ?)`,
  )
  .run(SEED_USERS.admin.id, retiredAt, retiredAt);
getDb()
  .prepare(
    `INSERT INTO room_members (room_id, actor_id, actor_kind, display_name, joined_at)
     VALUES ('room_seed_agentao', 'bot_seed_agentao', 'bot', 'bot_seed_agentao', ?)`,
  )
  .run(retiredAt);
getDb()
  .prepare(
    `INSERT INTO room_members (room_id, actor_id, actor_kind, display_name, joined_at)
     VALUES ('room_seed_robotao', 'bot_seed_agentao', 'bot', 'bot_seed_agentao', ?)`,
  )
  .run(retiredAt);
seedLocalDev();
// Retired-id room/bot/memberships survive seeding (DB-owned).
assert.ok(getRoomById('room_seed_agentao'));
assert.ok(getBotById('bot_seed_agentao'));
assert.ok(
  getDb()
    .prepare(`SELECT 1 AS ok FROM room_members WHERE room_id = ? OR actor_id = ?`)
    .get('room_seed_agentao', 'bot_seed_agentao'),
);
getDb().prepare(`DELETE FROM room_members WHERE room_id = ? OR actor_id = ?`).run('room_seed_agentao', 'bot_seed_agentao');
getDb().prepare(`DELETE FROM bots WHERE id = 'bot_seed_agentao'`).run();
getDb().prepare(`DELETE FROM rooms WHERE id = 'room_seed_agentao'`).run();
assert.equal(getRoomById('room_seed_robotao')?.name, 'Robotao');
assert.equal(getBotById('bot_seed_baotao')?.name, 'Baotao');
assert.equal(
  getDb()
    .prepare(`SELECT 1 AS ok FROM room_members WHERE room_id = ? AND actor_id = ?`)
    .get('room_seed_robotao', 'bot_seed_baotao') !== undefined,
  true,
);
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.glass.id)?.name, 'Glass');
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.devs.id)?.name, 'Devs');
assert.equal(getBotById('bot_seed_product')?.name, 'Product');

for (const room of [
  SEED_PUBLIC_ROOMS.glass,
  SEED_PUBLIC_ROOMS.devs,
  SEED_PUBLIC_ROOMS.minutes,
  SEED_PUBLIC_ROOMS.specs,
  SEED_PUBLIC_ROOMS.robotao,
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

const edited = prepareDurableMessage({
  roomId: chain.id,
  sender: brief,
  text: 'Ready',
});
assert.deepEqual(mentionedBotIds(edited.mentions), ['bot_seed_polish']);
getDb()
  .prepare(`UPDATE flows SET graph_json = ? WHERE id = ?`)
  .run(JSON.stringify(CHAIN_FLOW_GRAPH), SEED_CHAIN_FLOW.id);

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
  sender: { id: 'bot_seed_product', kind: 'bot', displayName: 'Product' },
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

const english = getRoomById(SEED_PUBLIC_ROOMS.glass.id)!;
assert.equal(english.autoActPolicy, 'decide');
assert.equal(english.flowId, null);
const englishSend = prepareDurableMessage({
  roomId: english.id,
  sender: { id: 'bot_seed_grammar', kind: 'bot', displayName: 'Proof' },
  text: 'Keep @Clip (id=bot_seed_concise kind=bot)',
});
assert.deepEqual(mentionedBotIds(englishSend.mentions), ['bot_seed_concise']);
assert.equal(englishSend.text, 'Keep @Clip (id=bot_seed_concise kind=bot)');

const fanout = parseFlowGraphInput({
  nodes: [
    { id: HUMAN_NODE_ID, kind: 'human' },
    { id: 'bot_seed_product', kind: 'bot' },
    { id: 'bot_seed_designer', kind: 'bot' },
    { id: 'bot_seed_architect', kind: 'bot' },
  ],
  edges: [
    { from: HUMAN_NODE_ID, to: 'bot_seed_product' },
    { from: 'bot_seed_product', to: 'bot_seed_designer' },
    { from: 'bot_seed_product', to: 'bot_seed_architect' },
    { from: 'bot_seed_designer', to: 'bot_seed_product' },
    { from: 'bot_seed_architect', to: 'bot_seed_product' },
    { from: 'bot_seed_product', to: HUMAN_NODE_ID },
  ],
});
assert.equal(fanout.ok, true);
if (!fanout.ok) throw new Error('expected a valid graph');
const badConditional = parseFlowGraphInput({
  nodes: [
    { id: HUMAN_NODE_ID, kind: 'human' },
    { id: 'bot_seed_checker', kind: 'bot', maxRounds: 3 },
    { id: 'bot_seed_worker', kind: 'bot' },
  ],
  edges: [
    { from: 'bot_seed_checker', to: 'bot_seed_worker', condition: 'revise' },
    { from: 'bot_seed_checker', to: HUMAN_NODE_ID },
  ],
});
assert.equal(badConditional.ok, false);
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
assert.equal(assigned?.autoActPolicy, 'mention');
const assignedPolicyRow = getDb()
  .prepare(`SELECT auto_act_policy FROM rooms WHERE id = ?`)
  .get(english.id) as { auto_act_policy: string };
assert.equal(assignedPolicyRow.auto_act_policy, 'mention');
const locked = updateRoom(english.id, { autoActPolicy: 'decide' });
assert.equal(locked?.flowId, savedFlow.id);
assert.equal(locked?.autoActPolicy, 'mention');
const renamed = updateRoom(english.id, { name: 'English renamed' });
assert.equal(renamed?.name, 'English renamed');
assert.equal(renamed?.flowId, savedFlow.id);

const dispatched = prepareDurableMessage({
  roomId: english.id,
  sender: { id: 'bot_seed_product', kind: 'bot', displayName: 'Product' },
  text: 'Plan @Architect (id=bot_seed_architect kind=bot) only',
});
assert.deepEqual(mentionedBotIds(dispatched.mentions), [
  'bot_seed_designer',
  'bot_seed_architect',
]);
assert.equal(
  dispatched.mentions.some((mention) => mention.kind === 'user' && mention.id === 'user_seed_admin'),
  true,
);
assert.match(dispatched.text, /id=bot_seed_designer kind=bot/);
assert.match(dispatched.text, /id=bot_seed_architect kind=bot/);

const back = prepareDurableMessage({
  roomId: english.id,
  sender: { id: 'bot_seed_designer', kind: 'bot', displayName: 'Designer' },
  text: 'Done @Architect (id=bot_seed_architect kind=bot)',
});
assert.deepEqual(mentionedBotIds(back.mentions), ['bot_seed_product']);

const fromHuman = prepareDurableMessage({
  roomId: english.id,
  sender: { id: 'user_seed_admin', kind: 'user', displayName: 'Admin' },
  text: 'Please @Architect (id=bot_seed_architect kind=bot)',
});
assert.deepEqual(mentionedBotIds(fromHuman.mentions), ['bot_seed_product']);

const cleared = updateRoom(english.id, { flowId: null, name: 'English' });
assert.equal(cleared?.flowId, null);
assert.equal(cleared?.autoActPolicy, 'mention');
assert.equal(updateRoom(english.id, { autoActPolicy: 'decide' })?.autoActPolicy, 'decide');
assert.equal(updateRoom(english.id, { autoActPolicy: 'always' })?.autoActPolicy, 'always');
assert.equal(updateRoom(english.id, { autoActPolicy: 'mention' })?.autoActPolicy, 'mention');
const afterClear = prepareDurableMessage({
  roomId: english.id,
  sender: brief,
  text: `Still @Compose (id=${composeId} kind=bot)`,
});
assert.equal(afterClear.text, `Still @Compose (id=${composeId} kind=bot)`);
assert.deepEqual(mentionedBotIds(afterClear.mentions), [composeId]);

// Collect round: human → Dispatcher → Survey / Researcher → Joiner(system)
// → Reviewer → human. The completing worker reply mentions nobody; the
// Joiner system message bundles both replies and mentions Reviewer.
const dispatcher = { id: 'bot_seed_dispatcher', kind: 'bot' as const, displayName: 'Dispatcher' };
const surveyId = 'bot_seed_survey';
const researcherId = 'bot_seed_researcher';
const reviewerId = 'bot_seed_reviewer';
const collectSend = (
  sender: { id: string; kind: 'bot' | 'user'; displayName: string },
  text: string,
) => {
  const prepared = prepareDurableMessage({ roomId: collectRoom.id, sender, text });
  insertMessage({
    roomId: collectRoom.id,
    sender,
    text: prepared.text,
    mentions: prepared.mentions,
  });
  if (prepared.systemMessage) {
    insertMessage({
      roomId: collectRoom.id,
      sender: {
        id: prepared.systemMessage.senderId,
        kind: 'system',
        displayName: prepared.systemMessage.displayName,
      },
      text: prepared.systemMessage.text,
      mentions: prepared.systemMessage.mentions,
    });
  }
  return prepared;
};
const ask = collectSend(
  { id: 'user_seed_admin', kind: 'user', displayName: 'Admin' },
  `Population of Bellevue? @Survey (id=${surveyId} kind=bot)`,
);
assert.deepEqual(mentionedBotIds(ask.mentions), [dispatcher.id]);
const fanOut = collectSend(
  dispatcher,
  `Survey: scope. Researcher: evidence. @Reviewer (id=${reviewerId} kind=bot)`,
);
assert.deepEqual(mentionedBotIds(fanOut.mentions), [surveyId, researcherId]);
const early = collectSend(
  { id: surveyId, kind: 'bot', displayName: 'Survey' },
  `Scope matters @Researcher (id=${researcherId} kind=bot) @Reviewer (id=${reviewerId} kind=bot)`,
);
assert.deepEqual(mentionedBotIds(early.mentions), []);
assert.equal(early.systemMessage, undefined);
const duplicate = collectSend(
  { id: surveyId, kind: 'bot', displayName: 'Survey' },
  `More scope @Reviewer (id=${reviewerId} kind=bot)`,
);
assert.deepEqual(mentionedBotIds(duplicate.mentions), []);
assert.equal(duplicate.systemMessage, undefined);
const last = collectSend(
  { id: researcherId, kind: 'bot', displayName: 'Researcher' },
  `About 140,000 in the city. @Survey (id=${surveyId} kind=bot)`,
);
assert.deepEqual(mentionedBotIds(last.mentions), []);
assert.ok(last.systemMessage);
assert.equal(last.systemMessage.senderId, COLLECT_JOIN_NODE_ID);
assert.deepEqual(mentionedBotIds(last.systemMessage.mentions), [reviewerId]);
assert.match(last.systemMessage.text, /^\[Joiner complete\] Collected 2 replies\./);
assert.equal(last.systemMessage.displayName, 'Joiner');
assert.match(last.systemMessage.text, /Human ask:\nPopulation of Bellevue\?/);
// Seed writes the bot name, and the bundle uses that display name.
assert.match(last.systemMessage.text, /--- Survey ---\nMore scope/);
assert.match(last.systemMessage.text, /--- Researcher ---\nAbout 140,000 in the city\./);
const storedJoin = listRoomMessages(collectRoom.id, 50).find(
  (message) => message.sender.kind === 'system',
);
assert.ok(storedJoin);
assert.equal(storedJoin.sender.id, COLLECT_JOIN_NODE_ID);
assert.equal(storedJoin.sender.displayName, 'Joiner');
assert.deepEqual(mentionedBotIds(storedJoin.mentions ?? []), [reviewerId]);
const summary = collectSend(
  { id: reviewerId, kind: 'bot', displayName: 'Reviewer' },
  `Bellevue is about 140,000 in the city. @Survey (id=${surveyId} kind=bot)`,
);
assert.deepEqual(mentionedBotIds(summary.mentions), []);
assert.equal(
  summary.mentions.some(
    (mention) => mention.kind === 'user' && mention.id === 'user_seed_admin',
  ),
  true,
);

// Check round: human → Worker → Checker → Decisioner. Checker ends with
// a PASS/FAIL verdict json block; the Decisioner branches revise (×3, capped) then
// else to the human; a fresh human ask resets, then pass to the human.
const worker = { id: 'bot_seed_worker', kind: 'bot' as const, displayName: 'Worker' };
const checker = { id: 'bot_seed_checker', kind: 'bot' as const, displayName: 'Checker' };
const checkerJson = (verdict: string) =>
  'Assessment.\n```json\n' +
  JSON.stringify({ verdict, feedback: 'notes' }) +
  '\n```';
const checkSend = (
  sender: { id: string; kind: 'bot' | 'user'; displayName: string },
  text: string,
) => {
  const prepared = prepareDurableMessage({ roomId: checkRoom.id, sender, text });
  insertMessage({
    roomId: checkRoom.id,
    sender,
    text: prepared.text,
    mentions: prepared.mentions,
  });
  if (prepared.systemMessage) {
    insertMessage({
      roomId: checkRoom.id,
      sender: {
        id: prepared.systemMessage.senderId,
        kind: 'system',
        displayName: prepared.systemMessage.displayName,
      },
      text: prepared.systemMessage.text,
      mentions: prepared.systemMessage.mentions,
    });
  }
  return prepared;
};
const checkAsk = checkSend(
  { id: 'user_seed_admin', kind: 'user', displayName: 'Admin' },
  'Write a short poem',
);
assert.deepEqual(mentionedBotIds(checkAsk.mentions), [worker.id]);
for (let round = 1; round <= 3; round++) {
  const draft = checkSend(worker, `Draft ${round}`);
  assert.deepEqual(mentionedBotIds(draft.mentions), [checker.id]);
  const revise = checkSend(checker, checkerJson('FAIL'));
  // Checker mentions nobody; the Decisioner message wakes Worker.
  assert.deepEqual(mentionedBotIds(revise.mentions), []);
  assert.ok(revise.systemMessage);
  assert.equal(revise.systemMessage.senderId, CHECK_DECISION_NODE_ID);
  assert.equal(revise.systemMessage.displayName, 'Decisioner');
  assert.match(revise.systemMessage.text, /^\[Decisioner\] revise — .*verdict="FAIL"/);
  assert.deepEqual(mentionedBotIds(revise.systemMessage.mentions), [worker.id], `revise ${round}`);
}
const draft4 = checkSend(worker, 'Draft 4');
assert.deepEqual(mentionedBotIds(draft4.mentions), [checker.id]);
const capped = checkSend(checker, checkerJson('FAIL'));
assert.ok(capped.systemMessage);
assert.match(capped.systemMessage.text, /^\[Decisioner\] else —/);
assert.match(capped.systemMessage.text, /\(revise limit reached\)/);
assert.deepEqual(mentionedBotIds(capped.systemMessage.mentions), []);
assert.equal(
  capped.systemMessage.mentions.some(
    (mention) => mention.kind === 'user' && mention.id === 'user_seed_admin',
  ),
  true,
);
const storedDecision = listRoomMessages(checkRoom.id, 50).find(
  (message) => message.sender.kind === 'system',
);
assert.ok(storedDecision);
assert.equal(storedDecision.sender.id, CHECK_DECISION_NODE_ID);
assert.equal(storedDecision.sender.displayName, 'Decisioner');
const checkAsk2 = checkSend(
  { id: 'user_seed_admin', kind: 'user', displayName: 'Admin' },
  'Shorter this time',
);
assert.deepEqual(mentionedBotIds(checkAsk2.mentions), [worker.id]);
checkSend(worker, 'A short poem, revised');
const passed = checkSend(checker, checkerJson('PASS'));
assert.ok(passed.systemMessage);
assert.match(passed.systemMessage.text, /^\[Decisioner\] pass — .*verdict="PASS"/);
assert.deepEqual(mentionedBotIds(passed.systemMessage.mentions), []);
assert.equal(
  passed.systemMessage.mentions.some(
    (mention) => mention.kind === 'user' && mention.id === 'user_seed_admin',
  ),
  true,
);
checkSend(worker, 'Another draft');
const noJson = checkSend(checker, 'I forgot the json block');
assert.ok(noJson.systemMessage);
assert.match(noJson.systemMessage.text, /^\[Decisioner\] else — no rule matched/);
assert.deepEqual(mentionedBotIds(noJson.systemMessage.mentions), []);
assert.equal(
  noJson.systemMessage.mentions.some(
    (mention) => mention.kind === 'user' && mention.id === 'user_seed_admin',
  ),
  true,
);

checkSend(worker, 'Yet another draft');
const badVerdict = checkSend(checker, checkerJson('MAYBE'));
assert.ok(badVerdict.systemMessage);
assert.match(badVerdict.systemMessage.text, /^\[Decisioner\] else — no rule matched/);
assert.deepEqual(mentionedBotIds(badVerdict.systemMessage.mentions), []);

const renamedChain = updateFlow(SEED_CHAIN_FLOW.id, { name: 'Chain (renamed)' });
assert.equal(renamedChain?.name, 'Chain (renamed)');
assert.equal(renamedChain?.created_by, SEED_USERS.admin.id);
const editedChain = updateFlow(SEED_CHAIN_FLOW.id, {
  graph: {
    nodes: [{ id: 'bot_seed_polish', kind: 'bot' }],
    edges: [],
  },
});
assert.deepEqual(editedChain?.graph.nodes, [{ id: 'bot_seed_polish', kind: 'bot' }]);
assert.equal(getFlowById(SEED_CHAIN_FLOW.id)?.name, 'Chain (renamed)');
const renamedCollect = updateFlow(SEED_COLLECT_FLOW.id, { name: 'Collect (renamed)' });
assert.equal(renamedCollect?.name, 'Collect (renamed)');
const editedCollect = updateFlow(SEED_COLLECT_FLOW.id, {
  graph: { nodes: [{ id: 'bot_seed_dispatcher', kind: 'bot' }], edges: [] },
});
assert.deepEqual(editedCollect?.graph.nodes, [{ id: 'bot_seed_dispatcher', kind: 'bot' }]);
assert.equal(deleteFlow(SEED_CHAIN_FLOW.id), true);
assert.equal(getFlowById(SEED_CHAIN_FLOW.id), undefined);
assert.equal(deleteFlow(SEED_COLLECT_FLOW.id), true);
assert.equal(getFlowById(SEED_COLLECT_FLOW.id), undefined);
updateRoom(chain.id, { name: 'Chain renamed', flowId: null });
updateRoom(english.id, { flowId: savedFlow.id });
seedLocalDev();
assert.equal(getRoomById(english.id)?.flowId, savedFlow.id);
// Missing flow rows are recreated (initial data), but existing rooms keep
// their stored name and flow assignment — seed does not reassign.
assert.equal(getRoomById(chain.id)?.flowId, null);
assert.equal(getRoomById(chain.id)?.name, 'Chain renamed');
assert.equal(getRoomById(collectRoom.id)?.flowId, null);
assert.equal(getRoomById(collectRoom.id)?.name, 'Collect');
// Restore assignments by hand for the checks below.
updateRoom(chain.id, { name: 'Chain', flowId: SEED_CHAIN_FLOW.id });
updateRoom(collectRoom.id, { flowId: SEED_COLLECT_FLOW.id });
const restored = getFlowById(SEED_CHAIN_FLOW.id);
assert.equal(restored?.name, 'Chain');
assert.equal(restored?.created_by, SEED_USERS.admin.id);
assert.deepEqual(restored?.graph, CHAIN_FLOW_GRAPH);
assert.deepEqual(getFlowById(SEED_COLLECT_FLOW.id)?.graph, COLLECT_FLOW_GRAPH);
assert.equal(getFlowById(SEED_COLLECT_FLOW.id)?.created_by, SEED_USERS.admin.id);
getDb()
  .prepare(`UPDATE rooms SET created_by = ? WHERE id = ?`)
  .run(SEED_USERS.guest.id, chain.id);
getDb()
  .prepare(`UPDATE bots SET created_by = ? WHERE id = ?`)
  .run(SEED_USERS.guest.id, 'bot_seed_dispatcher');
getDb()
  .prepare(`UPDATE flows SET created_by = ? WHERE id = ?`)
  .run(SEED_USERS.guest.id, SEED_COLLECT_FLOW.id);
seedLocalDev();
// created_by is DB-owned too.
assert.equal(getRoomById(chain.id)?.created_by, SEED_USERS.guest.id);
assert.equal(getBotById('bot_seed_dispatcher')?.created_by, SEED_USERS.guest.id);
assert.equal(getFlowById(SEED_COLLECT_FLOW.id)?.created_by, SEED_USERS.guest.id);
getDb().prepare(`UPDATE rooms SET created_by = ? WHERE id = ?`).run(SEED_USERS.admin.id, chain.id);
getDb().prepare(`UPDATE bots SET created_by = ? WHERE id = ?`).run(SEED_USERS.admin.id, 'bot_seed_dispatcher');
getDb().prepare(`UPDATE flows SET created_by = ? WHERE id = ?`).run(SEED_USERS.admin.id, SEED_COLLECT_FLOW.id);

deleteFlow(savedFlow.id);
assert.equal(getFlowById(savedFlow.id), undefined);
assert.equal(getRoomById(english.id)?.flowId, null);
assert.equal(getRoomById(english.id)?.autoActPolicy, 'mention');
assert.equal(getRoomById(chain.id)?.autoActPolicy, 'mention');

const { createApp } = await import('../src/http/app.ts');
const { createServer } = await import('node:http');
const httpServer = createServer(createApp());
await new Promise<void>((resolve) => {
  httpServer.listen(0, '127.0.0.1', () => resolve());
});
const httpPort = (httpServer.address() as { port: number }).port;

async function api(
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`http://127.0.0.1:${httpPort}${path}`, {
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
    body: { username: SEED_USERS.admin.username, password: SEED_USERS.admin.password },
  });
  assert.equal(login.status, 200);
  const token = login.body.sessionToken;
  assert.equal(typeof token, 'string');

  const createdAlways = await api('/api/rooms', {
    method: 'POST',
    token: token as string,
    body: { name: 'Always policy', autoActPolicy: 'always' },
  });
  assert.equal(createdAlways.status, 201);
  assert.equal((createdAlways.body.room as { autoActPolicy: string; flowId: string | null }).autoActPolicy, 'always');
  assert.equal((createdAlways.body.room as { flowId: string | null }).flowId ?? null, null);

  const created = await api('/api/rooms', {
    method: 'POST',
    token: token as string,
    body: { name: 'Policy lock', autoActPolicy: 'decide' },
  });
  assert.equal(created.status, 201);
  const createdRoom = created.body.room as { id: string; autoActPolicy: string; flowId: string | null };
  assert.equal(createdRoom.autoActPolicy, 'decide');
  assert.equal(createdRoom.flowId ?? null, null);
  const roomId = createdRoom.id;

  const decided = await api(`/api/rooms/${roomId}`, {
    method: 'PATCH',
    token: token as string,
    body: { autoActPolicy: 'decide' },
  });
  assert.equal(decided.status, 200);
  assert.equal((decided.body.room as { autoActPolicy: string }).autoActPolicy, 'decide');

  const assignedFlow = await api(`/api/rooms/${roomId}`, {
    method: 'PATCH',
    token: token as string,
    body: { flowId: SEED_CHAIN_FLOW.id },
  });
  assert.equal(assignedFlow.status, 200);
  assert.equal((assignedFlow.body.room as { flowId: string }).flowId, SEED_CHAIN_FLOW.id);
  assert.equal((assignedFlow.body.room as { autoActPolicy: string }).autoActPolicy, 'mention');

  const rejected = await api(`/api/rooms/${roomId}`, {
    method: 'PATCH',
    token: token as string,
    body: { autoActPolicy: 'always' },
  });
  assert.equal(rejected.status, 400);
  assert.match(String(rejected.body.message), /mention/);
  assert.equal(getRoomById(roomId)?.autoActPolicy, 'mention');
  assert.equal(getRoomById(roomId)?.flowId, SEED_CHAIN_FLOW.id);

  const rejectedTogether = await api(`/api/rooms/${roomId}`, {
    method: 'PATCH',
    token: token as string,
    body: { flowId: SEED_CHAIN_FLOW.id, autoActPolicy: 'decide' },
  });
  assert.equal(rejectedTogether.status, 400);
  assert.equal(getRoomById(roomId)?.autoActPolicy, 'mention');

  const restored = await api(`/api/rooms/${roomId}`, {
    method: 'PATCH',
    token: token as string,
    body: { flowId: null, autoActPolicy: 'decide' },
  });
  assert.equal(restored.status, 200);
  assert.equal((restored.body.room as { flowId: string | null }).flowId, null);
  assert.equal((restored.body.room as { autoActPolicy: string }).autoActPolicy, 'decide');

  const mentionOnly = await api(`/api/rooms/${roomId}`, {
    method: 'PATCH',
    token: token as string,
    body: { autoActPolicy: 'mention' },
  });
  assert.equal(mentionOnly.status, 200);
  assert.equal((mentionOnly.body.room as { autoActPolicy: string }).autoActPolicy, 'mention');
  assert.equal((mentionOnly.body.room as { flowId: string | null }).flowId, null);

  const incomplete = await api(`/api/rooms/${roomId}`, {
    method: 'PATCH',
    token: token as string,
    body: { flowId: '' },
  });
  assert.equal(incomplete.status, 400);
  assert.match(String(incomplete.body.message), /flow id is required/i);
  assert.equal(getRoomById(roomId)?.flowId, null);
  assert.equal(getRoomById(roomId)?.autoActPolicy, 'mention');

  const blankFlow = await api(`/api/rooms/${roomId}`, {
    method: 'PATCH',
    token: token as string,
    body: { flowId: '   ' },
  });
  assert.equal(blankFlow.status, 400);
  assert.match(String(blankFlow.body.message), /flow id is required/i);

  for (const policy of ['always', 'mention', 'decide'] as const) {
    const locked = await api(`/api/rooms/${roomId}`, {
      method: 'PATCH',
      token: token as string,
      body: { flowId: SEED_CHAIN_FLOW.id },
    });
    assert.equal(locked.status, 200);
    assert.equal((locked.body.room as { flowId: string }).flowId, SEED_CHAIN_FLOW.id);
    assert.equal((locked.body.room as { autoActPolicy: string }).autoActPolicy, 'mention');
    const smart = await api(`/api/rooms/${roomId}`, {
      method: 'PATCH',
      token: token as string,
      body: { flowId: null, autoActPolicy: policy },
    });
    assert.equal(smart.status, 200, policy);
    const smartRoom = smart.body.room as { flowId: string | null; autoActPolicy: string };
    assert.equal(smartRoom.flowId, null);
    assert.equal(smartRoom.autoActPolicy, policy);
  }

  const guestLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { username: SEED_USERS.guest.username, password: SEED_USERS.guest.password },
  });
  assert.equal(guestLogin.status, 200);
  const guestToken = guestLogin.body.sessionToken;
  assert.equal(typeof guestToken, 'string');
  const listed = await api('/api/rooms', { token: guestToken as string });
  assert.equal(listed.status, 200);
  const listedRooms = listed.body.rooms as Array<{ id: string; flowId: string | null; autoActPolicy: string }>;
  const listedCollect = listedRooms.find((room) => room.id === SEED_PUBLIC_ROOMS.collect.id);
  assert.ok(listedCollect);
  assert.equal(listedCollect.flowId, SEED_COLLECT_FLOW.id);
  assert.equal(listedCollect.autoActPolicy, 'mention');

  for (const seeded of [
    { id: SEED_PUBLIC_ROOMS.chain.id, flowId: SEED_CHAIN_FLOW.id },
    { id: SEED_PUBLIC_ROOMS.collect.id, flowId: SEED_COLLECT_FLOW.id },
  ]) {
    const denied = await api(`/api/rooms/${seeded.id}`, {
      method: 'PATCH',
      token: guestToken as string,
      body: { flowId: null, autoActPolicy: 'decide' },
    });
    assert.equal(denied.status, 403);
    assert.equal(getRoomById(seeded.id)?.flowId, seeded.flowId);
    assert.equal(getRoomById(seeded.id)?.autoActPolicy, 'mention');
    assert.equal(getRoomById(seeded.id)?.created_by, SEED_USERS.admin.id);
  }

  const guestRename = await api(`/api/flows/${SEED_CHAIN_FLOW.id}`, {
    method: 'PATCH',
    token: guestToken as string,
    body: { name: 'Guest chain' },
  });
  assert.equal(guestRename.status, 403);
  const adminRename = await api(`/api/flows/${SEED_CHAIN_FLOW.id}`, {
    method: 'PATCH',
    token: token as string,
    body: { name: 'Chain' },
  });
  assert.equal(adminRename.status, 200);
  assert.deepEqual(
    (adminRename.body.flow as { graph: unknown }).graph,
    JSON.parse(JSON.stringify(CHAIN_FLOW_GRAPH)) as unknown,
  );
  const graphEdited = await api(`/api/flows/${SEED_COLLECT_FLOW.id}`, {
    method: 'PATCH',
    token: token as string,
    body: { graph: { nodes: [], edges: [] } },
  });
  assert.equal(graphEdited.status, 200);
  assert.deepEqual((graphEdited.body.flow as { graph: unknown }).graph, {
    nodes: [],
    edges: [],
  });
  const adminCollectRename = await api(`/api/flows/${SEED_COLLECT_FLOW.id}`, {
    method: 'PATCH',
    token: token as string,
    body: { name: 'Collect', graph: COLLECT_FLOW_GRAPH },
  });
  assert.equal(adminCollectRename.status, 200);
  assert.deepEqual(
    (adminCollectRename.body.flow as { graph: unknown }).graph,
    JSON.parse(JSON.stringify(COLLECT_FLOW_GRAPH)) as unknown,
  );
} finally {
  await new Promise<void>((resolve, reject) => {
    httpServer.close((err) => (err ? reject(err) : resolve()));
  });
}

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
    ('room_seed_hub', 'Hub', 'public', 'mention', NULL, 'user_seed_admin', '2020-01-01T00:00:00.000Z'),
    ('room_seed_dev_team', 'Dev Team', 'public', 'mention', NULL, 'user_seed_admin', '2020-01-01T00:00:00.000Z'),
    ('room_custom_always', 'Custom', 'public', 'always', NULL, 'user_seed_admin', '2020-01-01T00:00:00.000Z'),
    ('room_custom_open', 'Custom open', 'public', 'open', NULL, 'user_seed_admin', '2020-01-01T00:00:00.000Z');
`);
legacy.close();

initDb(legacyPath);
migrateSchema();
const migratedChain = getFlowById('flow_seed_chain');
assert.ok(migratedChain);
assert.deepEqual(migratedChain.graph, CHAIN_FLOW_GRAPH);
assert.equal(getRoomById('room_seed_chain')?.flowId, 'flow_seed_chain');
const migratedSend = prepareDurableMessage({
  roomId: 'room_seed_chain',
  sender: { id: 'bot_seed_brief', kind: 'bot', displayName: 'Brief' },
  text: 'Ready @Polish (id=bot_seed_polish kind=bot)',
});
assert.deepEqual(mentionedBotIds(migratedSend.mentions), ['bot_seed_outline']);
const migratedEnglish = getRoomById('room_seed_glass');
assert.ok(migratedEnglish?.flowId);
assert.equal(migratedEnglish.autoActPolicy, 'mention');
const migratedEnglishRaw = getDb()
  .prepare(`SELECT auto_act_policy FROM rooms WHERE id = ?`)
  .get('room_seed_glass') as { auto_act_policy: string };
assert.equal(migratedEnglishRaw.auto_act_policy, 'mention');
assert.equal(getFlowById(migratedEnglish.flowId)?.graph.edges.length, 1);
assert.ok(getRoomById('room_seed_hub')); // retired room survives: DB-owned
assert.equal(getRoomById('room_custom_always')?.autoActPolicy, 'always');
assert.equal(getRoomById('room_custom_open')?.autoActPolicy, 'decide');
const customAlwaysRaw = getDb()
  .prepare(`SELECT auto_act_policy FROM rooms WHERE id = ?`)
  .get('room_custom_always') as { auto_act_policy: string };
const customOpenRaw = getDb()
  .prepare(`SELECT auto_act_policy FROM rooms WHERE id = ?`)
  .get('room_custom_open') as { auto_act_policy: string };
assert.equal(customAlwaysRaw.auto_act_policy, 'always');
assert.equal(customOpenRaw.auto_act_policy, 'decide');
// Ids renamed in place; stored display names are not force-renamed.
assert.equal(getRoomById('room_seed_glass')?.name, 'English');
assert.equal(getRoomById('room_seed_devs')?.name, 'Dev Team');
const roomCols = getDb()
  .prepare(`PRAGMA table_info(rooms)`)
  .all() as Array<{ name: string }>;
assert.equal(roomCols.some((col) => col.name === 'flow_id'), true);
assert.equal(roomCols.some((col) => col.name === 'bot_sequence_json'), false);

seedLocalDev();
assert.equal(getRoomById('room_seed_chain')?.flowId, SEED_CHAIN_FLOW.id);
assert.deepEqual(getFlowById(SEED_CHAIN_FLOW.id)?.graph, CHAIN_FLOW_GRAPH);
assert.equal(getRoomById('room_seed_glass')?.flowId, migratedEnglish.flowId);
assert.equal(getRoomById('room_seed_glass')?.autoActPolicy, 'mention');
const seededEnglishRaw = getDb()
  .prepare(`SELECT auto_act_policy FROM rooms WHERE id = ?`)
  .get('room_seed_glass') as { auto_act_policy: string };
assert.equal(seededEnglishRaw.auto_act_policy, 'mention');
assert.ok(getRoomById('room_seed_hub')); // retired room survives: DB-owned
// Ids renamed in place; stored display names are not force-renamed.
assert.equal(getRoomById('room_seed_glass')?.name, 'English');
assert.equal(getRoomById('room_seed_devs')?.name, 'Dev Team');
assert.equal(getRoomById('room_seed_chain')?.autoActPolicy, 'mention');
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.collect.id)?.flowId, SEED_COLLECT_FLOW.id);
assert.deepEqual(getFlowById(SEED_COLLECT_FLOW.id)?.graph, COLLECT_FLOW_GRAPH);
assert.equal(getRoomById(SEED_PUBLIC_ROOMS.collect.id)?.created_by, SEED_USERS.admin.id);

closeDb();

const checkedPath = path.join(dir, 'checked.sqlite');
const checked = new DatabaseSync(checkedPath);
checked.exec(`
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
  CREATE TABLE flows (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    impl TEXT NOT NULL DEFAULT 'graph' CHECK (impl IN ('chain', 'graph', 'collect')),
    graph_json TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  INSERT INTO flows (id, name, impl, graph_json, created_by, created_at, updated_at)
  VALUES
    ('flow_seed_chain', 'Chain', 'chain', '{"nodes":[],"edges":[]}',
     'user_seed_admin', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z'),
    ('flow_seed_collect', 'Collect', 'collect', '{"nodes":[],"edges":[]}',
     'user_seed_admin', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z'),
    ('flow_custom', 'Custom', 'graph',
     '{"nodes":[{"id":"bot_seed_brief","kind":"bot"}],"edges":[]}',
     'user_seed_admin', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z');
`);
checked.close();
initDb(checkedPath);
migrateSchema();
const flowCols = getDb()
  .prepare(`PRAGMA table_info(flows)`)
  .all() as Array<{ name: string }>;
assert.equal(flowCols.some((col) => col.name === 'impl'), false);
assert.deepEqual(getFlowById(SEED_CHAIN_FLOW.id)?.graph, CHAIN_FLOW_GRAPH);
assert.deepEqual(getFlowById(SEED_COLLECT_FLOW.id)?.graph, COLLECT_FLOW_GRAPH);
assert.deepEqual(getFlowById('flow_custom')?.graph.nodes, [
  { id: 'bot_seed_brief', kind: 'bot' },
]);

// An unedited seeded Collect flow holding the legacy Dispatch-joiner
// graph converts in place (node/edge order does not matter); an edited
// graph and a non-seeded flow with the legacy shape are left alone.
const legacyCollectGraph = {
  nodes: [
    { id: 'bot_seed_reviewer', kind: 'bot' },
    { id: 'bot_seed_dispatcher', kind: 'bot', join: 'all' },
    { id: 'bot_seed_survey', kind: 'bot' },
  ],
  edges: [
    { from: 'bot_seed_reviewer', to: 'bot_seed_dispatcher' },
    { from: 'bot_seed_dispatcher', to: 'bot_seed_reviewer' },
    { from: 'bot_seed_survey', to: 'bot_seed_dispatcher' },
    { from: 'bot_seed_dispatcher', to: 'bot_seed_survey' },
  ],
};
getDb()
  .prepare(`UPDATE flows SET graph_json = ? WHERE id = ?`)
  .run(JSON.stringify(legacyCollectGraph), SEED_COLLECT_FLOW.id);
getDb()
  .prepare(`UPDATE flows SET graph_json = ? WHERE id = ?`)
  .run(JSON.stringify(legacyCollectGraph), 'flow_custom');
migrateSchema();
assert.deepEqual(getFlowById(SEED_COLLECT_FLOW.id)?.graph, COLLECT_FLOW_GRAPH);
assert.deepEqual(
  getFlowById('flow_custom')?.graph.nodes.map((node) => node.id).sort(),
  ['bot_seed_dispatcher', 'bot_seed_reviewer', 'bot_seed_survey'],
);
// The previous seeded shape (Reviewer join:'all', no Joiner) also
// converts in place; the same shape on a non-seeded flow does not.
const previousCollectGraph = {
  nodes: [
    { id: 'human', kind: 'human' },
    { id: 'bot_seed_dispatcher', kind: 'bot' },
    { id: 'bot_seed_survey', kind: 'bot' },
    { id: 'bot_seed_researcher', kind: 'bot' },
    { id: 'bot_seed_reviewer', kind: 'bot', join: 'all' },
  ],
  edges: [
    { from: 'human', to: 'bot_seed_dispatcher' },
    { from: 'bot_seed_dispatcher', to: 'bot_seed_survey' },
    { from: 'bot_seed_dispatcher', to: 'bot_seed_researcher' },
    { from: 'bot_seed_survey', to: 'bot_seed_reviewer' },
    { from: 'bot_seed_researcher', to: 'bot_seed_reviewer' },
    { from: 'bot_seed_reviewer', to: 'human' },
  ],
};
getDb()
  .prepare(`UPDATE flows SET graph_json = ? WHERE id = ?`)
  .run(JSON.stringify(previousCollectGraph), SEED_COLLECT_FLOW.id);
getDb()
  .prepare(`UPDATE flows SET graph_json = ? WHERE id = ?`)
  .run(JSON.stringify(previousCollectGraph), 'flow_custom');
migrateSchema();
assert.deepEqual(getFlowById(SEED_COLLECT_FLOW.id)?.graph, COLLECT_FLOW_GRAPH);
assert.equal(
  getFlowById('flow_custom')?.graph.nodes.some((node) => node.kind === 'system'),
  false,
);
const editedCollectGraph = {
  nodes: legacyCollectGraph.nodes,
  edges: legacyCollectGraph.edges.slice(0, 3),
};
getDb()
  .prepare(`UPDATE flows SET name = ?, graph_json = ? WHERE id = ?`)
  .run('Collect (mine)', JSON.stringify(editedCollectGraph), SEED_COLLECT_FLOW.id);
migrateSchema();
assert.equal(getFlowById(SEED_COLLECT_FLOW.id)?.name, 'Collect (mine)');
assert.deepEqual(getFlowById(SEED_COLLECT_FLOW.id)?.graph.edges, editedCollectGraph.edges);

// An unedited seeded Check flow holding the old ROUTE-branching graph
// converts to the Decisioner graph in place; an edited Check graph and
// a non-seeded flow with the old shape are left alone.
const previousCheckGraph = {
  nodes: [
    { id: 'human', kind: 'human' },
    { id: 'bot_seed_worker', kind: 'bot' },
    { id: 'bot_seed_checker', kind: 'bot', maxRounds: 3 },
  ],
  edges: [
    { from: 'human', to: 'bot_seed_worker' },
    { from: 'bot_seed_worker', to: 'bot_seed_checker' },
    { from: 'bot_seed_checker', to: 'human', condition: 'pass' },
    { from: 'bot_seed_checker', to: 'bot_seed_worker', condition: 'revise' },
    { from: 'bot_seed_checker', to: 'human', condition: 'else' },
  ],
};
getDb()
  .prepare(
    `INSERT INTO flows (id, name, graph_json, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
  .run(
    SEED_CHECK_FLOW.id,
    'Check',
    JSON.stringify(previousCheckGraph),
    'user_seed_admin',
    '2020-01-01T00:00:00.000Z',
    '2020-01-01T00:00:00.000Z',
  );
getDb()
  .prepare(`UPDATE flows SET graph_json = ? WHERE id = ?`)
  .run(JSON.stringify(previousCheckGraph), 'flow_custom');
migrateSchema();
assert.deepEqual(getFlowById(SEED_CHECK_FLOW.id)?.graph, CHECK_FLOW_GRAPH);
assert.equal(
  getFlowById('flow_custom')?.graph.nodes.some((node) => node.kind === 'system'),
  false,
);
// The intermediate score-rules Decisioner graph (synced before the
// PASS/FAIL simplification; server may have restarted on it) also
// converts in place, keeping saved canvas positions; the same shape on
// a non-seeded flow is left alone.
const scoreCheckGraph = {
  nodes: [
    { id: 'human', kind: 'human' },
    { id: 'bot_seed_worker', kind: 'bot', position: { x: 10, y: 20 } },
    { id: 'bot_seed_checker', kind: 'bot' },
    {
      id: 'sys_decision_check',
      kind: 'system',
      systemOp: 'decision',
      maxRounds: 3,
      rules: [
        { label: 'pass', expression: 'score >= 80 and blockingIssues == 0' },
        { label: 'revise', expression: 'score < 80 or blockingIssues > 0' },
      ],
    },
  ],
  edges: [
    { from: 'human', to: 'bot_seed_worker' },
    { from: 'bot_seed_worker', to: 'bot_seed_checker' },
    { from: 'bot_seed_checker', to: 'sys_decision_check' },
    { from: 'sys_decision_check', to: 'human', condition: 'pass' },
    { from: 'sys_decision_check', to: 'bot_seed_worker', condition: 'revise' },
    { from: 'sys_decision_check', to: 'human', condition: 'else' },
  ],
};
getDb()
  .prepare(`UPDATE flows SET graph_json = ? WHERE id = ?`)
  .run(JSON.stringify(scoreCheckGraph), SEED_CHECK_FLOW.id);
getDb()
  .prepare(`UPDATE flows SET graph_json = ? WHERE id = ?`)
  .run(JSON.stringify(scoreCheckGraph), 'flow_custom');
migrateSchema();
assert.deepEqual(getFlowById(SEED_CHECK_FLOW.id)?.graph, {
  ...CHECK_FLOW_GRAPH,
  nodes: CHECK_FLOW_GRAPH.nodes.map((node) =>
    node.id === 'bot_seed_worker' ? { ...node, position: { x: 10, y: 20 } } : node,
  ),
});
assert.deepEqual(
  getFlowById('flow_custom')?.graph.nodes.find(
    (node) => node.id === 'sys_decision_check',
  )?.rules,
  scoreCheckGraph.nodes[3].rules,
);
const editedCheckGraph = {
  nodes: previousCheckGraph.nodes.map((node) =>
    node.id === 'bot_seed_checker' ? { ...node, maxRounds: 5 } : node,
  ),
  edges: previousCheckGraph.edges,
};
getDb()
  .prepare(`UPDATE flows SET graph_json = ? WHERE id = ?`)
  .run(JSON.stringify(editedCheckGraph), SEED_CHECK_FLOW.id);
migrateSchema();
assert.deepEqual(getFlowById(SEED_CHECK_FLOW.id)?.graph, editedCheckGraph);
closeDb();

// Seed id renames: an existing database with pre-rename room/bot/token ids
// and history renames in place; nothing is lost and token hashes stay.
const renamePath = path.join(dir, 'rename.sqlite');
initDb(renamePath);
{
  const db = getDb();
  const at = '2020-01-01T00:00:00.000Z';
  db.prepare(
    `INSERT INTO users (id, username, display_name, password_hash, role, created_at)
     VALUES ('user_seed_admin', 'admin', 'Admin', 'x', 'admin', ?)`,
  ).run(at);
  const insertRoom = db.prepare(
    `INSERT INTO rooms (id, name, visibility, auto_act_policy, created_by, created_at)
     VALUES (?, ?, 'public', 'mention', 'user_seed_admin', ?)`,
  );
  insertRoom.run('room_seed_english', 'Glass', at);
  insertRoom.run('room_seed_dev_team', 'Devs', at);
  insertRoom.run('room_seed_doc_analysis', 'Minutes', at);
  insertRoom.run('room_seed_review', 'Specs', at);
  // Pre-role-removal database: legacy bots.role column with data.
  db.exec(`ALTER TABLE bots ADD COLUMN role TEXT`);
  const insertBot = db.prepare(
    `INSERT INTO bots (id, name, token_hash, token_prefix, role, description,
       capabilities_json, auto_act, created_by, created_at, updated_at)
     VALUES (?, ?, ?, 'chtb_local_', ?, ?, '[]', 'mention', 'user_seed_admin', ?, ?)`,
  );
  const oldBots: Array<[string, string, string | null, string]> = [
    ['bot_seed_proof', 'Grammar', 'corrector', 'duty'],
    ['bot_seed_clip', 'Concise', 'condense', 'duty'],
    ['bot_seed_bloom', 'Enrich', 'enrich', 'duty'],
    ['bot_seed_han', 'Chinese', 'translate-zh', 'duty'],
    ['bot_seed_eng', 'English', 'translate-en', 'duty'],
    ['bot_seed_quality', 'Tester', 'quality', 'duty'],
    ['bot_seed_dispatch', 'Dispatcher', 'dispatcher', 'duty'],
    ['bot_seed_review', 'Reviewer', 'reviewer', 'duty'],
    ['bot_seed_interface_designer', 'Interface designer', 'interface_designer', 'Role: Interface designer. ask @Tester (id=bot_seed_quality kind=bot)'],
  ];
  for (const [id, name, role, description] of oldBots) {
    insertBot.run(id, name, `hash-${id}`, role, description, at, at);
    db.prepare(
      `INSERT INTO bot_tokens (id, bot_id, token_hash, token_prefix, label, created_at)
       VALUES (?, ?, ?, 'chtb_local_', 'local-dev', ?)`,
    ).run(id.replace('bot_', 'tok_'), id, `hash-${id}`, at);
  }
  const insertMember = db.prepare(
    `INSERT INTO room_members (room_id, actor_id, actor_kind, display_name, joined_at)
     VALUES (?, ?, 'bot', ?, ?)`,
  );
  insertMember.run('room_seed_english', 'bot_seed_proof', 'Grammar', at);
  insertMember.run('room_seed_dev_team', 'bot_seed_quality', 'Tester', at);
  insertMember.run('room_seed_dev_team', 'bot_seed_interface_designer', 'Interface designer', at);
  insertMember.run('room_seed_doc_analysis', 'bot_seed_han', 'Chinese', at);
  insertMember.run('room_seed_review', 'bot_seed_review', 'Reviewer', at);
  db.prepare(
    `INSERT INTO messages (id, room_id, sender_id, sender_kind, sender_display_name, text, created_at)
     VALUES ('msg_1', 'room_seed_dev_team', 'user_seed_admin', 'user', 'Admin',
             'ping @Tester (id=bot_seed_quality kind=bot) and @Reader (id=bot_seed_review_reader kind=bot)', ?)`,
  ).run(at);
  db.prepare(
    `INSERT INTO messages (id, room_id, sender_id, sender_kind, sender_display_name, text, created_at)
     VALUES ('msg_2', 'room_seed_dev_team', 'bot_seed_quality', 'bot', 'Tester', 'verdict: pass', ?)`,
  ).run(at);
  db.prepare(
    `INSERT INTO message_mentions (message_id, mention_id, mention_kind, display_name)
     VALUES ('msg_1', 'bot_seed_quality', 'bot', 'Tester'),
            ('msg_1', 'room_seed_dev_team', 'room', 'Devs')`,
  ).run();
  db.prepare(
    `INSERT INTO bot_sessions (bot_id, room_id, runtime_session_id, last_seen_message_id, created_at, updated_at)
     VALUES ('bot_seed_quality', 'room_seed_dev_team', 'sess-1', 'msg_2', ?, ?)`,
  ).run(at, at);
  db.prepare(
    `INSERT INTO room_active_interlocutors (room_id, user_id, bot_id, updated_at)
     VALUES ('room_seed_dev_team', 'user_seed_admin', 'bot_seed_quality', ?)`,
  ).run(at);
  db.prepare(
    `INSERT INTO bot_reply_claims (bot_id, inbound_message_id, created_at)
     VALUES ('bot_seed_quality', 'msg_1', ?)`,
  ).run(at);
  db.prepare(
    `INSERT INTO flows (id, name, graph_json, created_by, created_at, updated_at)
     VALUES ('flow_custom_rename', 'Mine', ?, 'user_seed_admin', ?, ?)`,
  ).run(
    JSON.stringify({
      nodes: [
        { id: 'bot_seed_dispatch', kind: 'bot' },
        { id: 'bot_seed_review', kind: 'bot' },
        { id: 'bot_seed_review_reader', kind: 'bot' },
      ],
      edges: [
        { from: 'bot_seed_dispatch', to: 'bot_seed_review' },
        { from: 'bot_seed_review', to: 'bot_seed_review_reader' },
      ],
    }),
    at,
    at,
  );
}
migrateSchema();
{
  const db = getDb();
  const ids = (sql: string) =>
    (db.prepare(sql).all() as Array<{ id: string }>).map((row) => row.id).sort();
  assert.deepEqual(ids(`SELECT id FROM rooms`), [
    'room_seed_devs',
    'room_seed_glass',
    'room_seed_minutes',
    'room_seed_specs',
  ]);
  assert.deepEqual(ids(`SELECT id FROM bots`), [
    'bot_seed_chinese',
    'bot_seed_concise',
    'bot_seed_designer',
    'bot_seed_dispatcher',
    'bot_seed_english',
    'bot_seed_enrich',
    'bot_seed_grammar',
    'bot_seed_reviewer',
    'bot_seed_tester',
  ]);
  assert.deepEqual(ids(`SELECT id FROM bot_tokens`), [
    'tok_seed_chinese',
    'tok_seed_concise',
    'tok_seed_designer',
    'tok_seed_dispatcher',
    'tok_seed_english',
    'tok_seed_enrich',
    'tok_seed_grammar',
    'tok_seed_reviewer',
    'tok_seed_tester',
  ]);
  // Token hash (the credential) is untouched by the id rename.
  const testerToken = db
    .prepare(`SELECT bot_id, token_hash FROM bot_tokens WHERE id = 'tok_seed_tester'`)
    .get() as { bot_id: string; token_hash: string };
  assert.equal(testerToken.bot_id, 'bot_seed_tester');
  assert.equal(testerToken.token_hash, 'hash-bot_seed_quality');
  // Role column dropped by migration; bots and history intact.
  const botCols = db.prepare(`PRAGMA table_info(bots)`).all() as Array<{ name: string }>;
  assert.equal(botCols.some((col) => col.name === 'role'), false);
  assert.equal(getBotById('bot_seed_designer')?.name, 'Designer');
  assert.match(
    getBotById('bot_seed_designer')?.description ?? '',
    /Role: Designer\. ask @Tester \(id=bot_seed_tester kind=bot\)/,
  );
  assert.equal(
    listRoomMembers('room_seed_devs').find(
      (member) => member.actor_id === 'bot_seed_designer',
    )?.display_name,
    'Designer',
  );
  assert.deepEqual(
    listRoomMembers('room_seed_glass').map((member) => member.actor_id),
    ['bot_seed_grammar'],
  );
  assert.deepEqual(
    listRoomMembers('room_seed_specs').map((member) => member.actor_id),
    ['bot_seed_reviewer'],
  );
  const messages = listRoomMessages('room_seed_devs');
  assert.equal(messages.length, 2);
  assert.match(messages[0]!.text, /id=bot_seed_tester kind=bot/);
  // Disambiguated ids are not rewritten by a prefix rename.
  assert.match(messages[0]!.text, /id=bot_seed_review_reader kind=bot/);
  assert.equal(messages[1]!.sender.id, 'bot_seed_tester');
  const mentions = db
    .prepare(`SELECT mention_id, mention_kind FROM message_mentions ORDER BY mention_kind`)
    .all() as Array<{ mention_id: string; mention_kind: string }>;
  assert.deepEqual(
    mentions.map((mention) => ({ ...mention })),
    [
    { mention_id: 'bot_seed_tester', mention_kind: 'bot' },
      { mention_id: 'room_seed_devs', mention_kind: 'room' },
    ],
  );
  const session = db
    .prepare(`SELECT bot_id, room_id, runtime_session_id FROM bot_sessions`)
    .get() as { bot_id: string; room_id: string; runtime_session_id: string };
  assert.deepEqual({ ...session }, {
    bot_id: 'bot_seed_tester',
    room_id: 'room_seed_devs',
    runtime_session_id: 'sess-1',
  });
  const interlocutor = db
    .prepare(`SELECT room_id, bot_id FROM room_active_interlocutors`)
    .get() as { room_id: string; bot_id: string };
  assert.deepEqual({ ...interlocutor }, {
    room_id: 'room_seed_devs',
    bot_id: 'bot_seed_tester',
  });
  const claim = db.prepare(`SELECT bot_id FROM bot_reply_claims`).get() as {
    bot_id: string;
  };
  assert.equal(claim.bot_id, 'bot_seed_tester');
  assert.deepEqual(
    getFlowById('flow_custom_rename')?.graph.nodes.map((node) => node.id),
    ['bot_seed_dispatcher', 'bot_seed_reviewer', 'bot_seed_review_reader'],
  );
  assert.deepEqual(getFlowById('flow_custom_rename')?.graph.edges, [
    { from: 'bot_seed_dispatcher', to: 'bot_seed_reviewer' },
    { from: 'bot_seed_reviewer', to: 'bot_seed_review_reader' },
  ]);
  assert.deepEqual(db.prepare(`PRAGMA foreign_key_check`).all(), []);
}
// Idempotent: a second boot changes nothing.
migrateSchema();
assert.equal(getRoomById('room_seed_glass')?.name, 'Glass');
assert.ok(getBotById('bot_seed_tester'));
closeDb();

// Conflict: when both old and new ids exist, that rename is skipped (no
// merge/delete) while unrelated renames still apply.
const conflictPath = path.join(dir, 'rename-conflict.sqlite');
initDb(conflictPath);
{
  const db = getDb();
  const at = '2020-01-01T00:00:00.000Z';
  db.prepare(
    `INSERT INTO users (id, username, display_name, password_hash, role, created_at)
     VALUES ('user_seed_admin', 'admin', 'Admin', 'x', 'admin', ?)`,
  ).run(at);
  const insertRoom = db.prepare(
    `INSERT INTO rooms (id, name, visibility, auto_act_policy, created_by, created_at)
     VALUES (?, ?, 'public', 'mention', 'user_seed_admin', ?)`,
  );
  insertRoom.run('room_seed_english', 'Glass', at);
  insertRoom.run('room_seed_glass', 'Old Glass', at);
  const insertBot = db.prepare(
    `INSERT INTO bots (id, name, token_hash, token_prefix, capabilities_json, auto_act, created_by, created_at, updated_at)
     VALUES (?, ?, ?, 'chtb_local_', '[]', 'mention', 'user_seed_admin', ?, ?)`,
  );
  insertBot.run('bot_seed_quality', 'Tester', 'hash-quality', at, at);
  insertBot.run('bot_seed_tester', 'Old Tester', 'hash-old-tester', at, at);
  insertBot.run('bot_seed_han', 'Chinese', 'hash-han', at, at);
}
migrateSchema();
assert.ok(getRoomById('room_seed_english'));
assert.ok(getRoomById('room_seed_glass'));
assert.ok(getBotById('bot_seed_quality'));
assert.equal(getBotById('bot_seed_tester')?.name, 'Old Tester');
assert.ok(getBotById('bot_seed_chinese'));
assert.equal(getBotById('bot_seed_han'), undefined);
closeDb();

// [SILENT] duty strip (all bots): saved duties lose the exact seeded
// sentence/line, separable guidance is kept, the rest of the duty is
// preserved exactly, and a hand-edited variant is untouched.
const silentPath = path.join(dir, 'silent-duty.sqlite');
initDb(silentPath);
const glassLongDuty =
  'Reply in this exact shape. If you have nothing useful to post after a wake, reply with exactly [SILENT] (runtime posts no chat message) — never post whitespace-only or instruction-about-empty-lines text. Job: correct grammar.';
const glassShortDuty =
  'Role: Teacher. You do not translate. If you have nothing useful to post after a wake, reply with exactly [SILENT] (runtime posts no chat message).';
const devsDuty =
  'Role: Tester. When you truly have nothing to add after a wake: reply with exactly [SILENT] and nothing else (runtime posts no chat message).';
const bulletDuty =
  'Job: review.\n* When you truly have nothing to add after a wake: reply with exactly [SILENT] and nothing else (runtime posts no chat message). Never post blank-only replies or text that only describes empty lines.\n* Be specific.';
const handEditedDuty =
  'My own rule: if bored, say [SILENT] please. Do not touch this.';
{
  const db = getDb();
  const at = '2020-01-01T00:00:00.000Z';
  db.prepare(
    `INSERT INTO users (id, username, display_name, password_hash, role, created_at)
     VALUES ('user_seed_admin', 'admin', 'Admin', 'x', 'admin', ?)`,
  ).run(at);
  const insertBot = db.prepare(
    `INSERT INTO bots (id, name, token_hash, token_prefix, description, capabilities_json, auto_act, created_by, created_at, updated_at)
     VALUES (?, ?, ?, 'chtb_local_', ?, '[]', 'mention', 'user_seed_admin', ?, ?)`,
  );
  insertBot.run('bot_seed_grammar', 'Grammar', 'hash-grammar', glassLongDuty, at, at);
  insertBot.run('bot_seed_enrich', 'Enrich', 'hash-enrich', glassLongDuty, at, at);
  insertBot.run('bot_seed_teacher', 'Teacher', 'hash-teacher', glassShortDuty, at, at);
  insertBot.run('bot_seed_tester', 'Tester', 'hash-tester', devsDuty, at, at);
  insertBot.run('bot_seed_product', 'Product', 'hash-product', bulletDuty, at, at);
  insertBot.run('bot_custom', 'Custom', 'hash-custom', handEditedDuty, at, at);
}
migrateSchema();
assert.equal(
  getBotById('bot_seed_grammar')?.description,
  'Reply in this exact shape. Job: correct grammar.',
);
assert.equal(
  getBotById('bot_seed_enrich')?.description,
  'Reply in this exact shape. Job: correct grammar.',
);
assert.equal(
  getBotById('bot_seed_teacher')?.description,
  'Role: Teacher. You do not translate.',
);
assert.equal(getBotById('bot_seed_tester')?.description, 'Role: Tester.');
assert.equal(
  getBotById('bot_seed_product')?.description,
  'Job: review.\n* Never post blank-only replies or text that only describes empty lines.\n* Be specific.',
);
assert.equal(getBotById('bot_custom')?.description, handEditedDuty);
// Idempotent: a second boot changes nothing.
migrateSchema();
assert.equal(
  getBotById('bot_seed_teacher')?.description,
  'Role: Teacher. You do not translate.',
);
assert.equal(getBotById('bot_seed_tester')?.description, 'Role: Tester.');
assert.equal(getBotById('bot_custom')?.description, handEditedDuty);

// Bot information is managed in the database once the bot exists there:
// register (runtime-only update) must not overwrite the stored profile,
// and a client rename survives re-register.
{
  const before = getBotById('bot_seed_tester');
  assert.ok(before);
  const registered = updateBotProfile('bot_seed_tester', {
    runtime: { implementation: 'claude-code', model: 'test-model' },
  });
  assert.equal(registered.name, before.name);
  assert.equal(registered.description, before.description);
  assert.equal(registered.capabilities_json, before.capabilities_json);
  assert.equal(registered.auto_act, before.auto_act);
  assert.match(registered.runtime_json ?? '', /test-model/);

  // Client rename, then re-register: rename sticks.
  updateBotProfile('bot_seed_tester', { name: 'Mr. Lee' });
  const afterReregister = updateBotProfile('bot_seed_tester', {
    runtime: { implementation: 'claude-code', model: 'other-model' },
  });
  assert.equal(afterReregister.name, 'Mr. Lee');
  assert.match(afterReregister.runtime_json ?? '', /other-model/);

  // Brand-new bot: created with the reported profile (HTTP API / seed path).
  const { bot: created } = createBot({
    name: 'Newcomer',
    description: 'Help out.',
    capabilities: ['help'],
    autoAct: 'always',
  });
  assert.equal(created.name, 'Newcomer');
  assert.equal(created.description, 'Help out.');
  assert.equal(created.auto_act, 'always');
}
closeDb();
console.log('room flows ok');
