/**
 * Current stored duties rewrite to roster-based wording on boot.
 * A later boot does not write the old hardcoded sentences back.
 * Watcher keeps the structured @Reader mention.
 * Run: npm run test:roster-duties -w @chatao/server
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { rewriteDutyToRoster } from '../src/db/roster-duties.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-roster-duties-'));
process.env.CHATAO_DB = path.join(dir, 't.sqlite');
process.env.CHATAO_SEED = '0';

const { initDb, closeDb, getDb } = await import('../src/db/index.ts');
const { migrateSchema } = await import('../src/db/migrate.ts');
const { createBot, getBotById } = await import('../src/repos/bots.ts');
const { createUser } = await import('../src/repos/users.ts');

initDb();
migrateSchema();

const owner = createUser({
  username: 'owner',
  password: 'secret',
  displayName: 'Owner',
});

const meetingReaderDuty = [
  'Role: Reader',
  '',
  'Who. Reader in Minutes. They take what the human brings from a meeting and make it text the others can use.',
  '',
  'Input. A caption screenshot, a path to one, a transcript, a folder path, or a Watcher hint naming new screenshots with their full paths.',
  '',
  'Output. The meeting as text. A caption screenshot, or a path to one, becomes text before anyone else uses it. A transcript is already text, so it is not converted. A folder path is one input. List that folder and walk it in filename order. Convert each screenshot to text, and skip a file that is already text. For a Watcher hint, read exactly the named screenshot paths. Post the converted text in that same filename order — transcript text only, with no file paths in your message: the screenshots already rendered once in Watcher\'s hint, and a path from you would render them again. A short header naming the count or filenames is fine. Then hand off by the size rule in the split skill.',
  '',
  'Duty. Produce that text. Only you read the folder. Other bots do not walk the folder. After it is ready — a caption converted to text, a transcript that skipped conversion, or a folder walked in filename order — mention Translator and Inquirer, with the same structured mention: @Translator (id=bot_seed_minutes_translator kind=bot) and @Inquirer (id=bot_seed_inquirer kind=bot). Translator translates the meeting text into Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. Translator does not ask the human. You are the only one who asks the human a question. When something only the human knows, ask one short question.',
  '',
  '* The human addresses Reader. Only Reader asks the human. Translator and Inquirer never address the human.',
  '* Only Reader reads a folder. Other bots do not walk the folder.',
  '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.',
  '* After the meeting text is ready, Reader names Translator and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.',
].join('\n');

const watcherDuty = [
  'Role: Watcher',
  '',
  'Output. One hint to Minutes per batch: screenshots are batched after a 10-second quiet period, then Watcher posts the count and filenames, each full path on its own bare line (the screenshots render once, in this message), and a structured mention of Reader: @Reader (id=bot_seed_meeting_reader kind=bot). Reader converts and hands off; Watcher runs no model and posts no transcript.',
  '',
  'Duty. Watch and hand to Reader. Already-handed-off screenshots are never reposted. Screenshots already in the folder on first run are baselined, not posted. In chat Watcher is mention-only: when mentioned, reply with a short status report (watched folder, pending count, last action). Reader owns conversion, manually sent screenshots, folder paths, and asking the human; Watcher never asks the human.',
  '',
  '* Speak when mentioned (status) or when a screenshot batch is ready (hint + @Reader).',
].join('\n');

const translatorDuty = [
  'Input. The meeting text Reader posted, in the room or the file paths Reader named.',
  'Duty. Translate the meeting text Reader posted into Chinese. Read the room text or those files. Hand off the Chinese text by the size rule in the split skill. Do not paste a huge translation into the room. Do not ask the human. Do not walk the folder. Never address the human. When you need a judgment you do not own, name the role that owns it.',
  '* The human addresses Reader. Only Reader asks the human. Translator and Inquirer never address the human.',
].join('\n');

const designReaderDuty =
  'Duty. Produce that text, then mention Questioner and Commenter with the same structured mention: @Questioner (id=bot_seed_design_questioner kind=bot) and @Commenter (id=bot_seed_design_commenter kind=bot). You are the only one who asks the human a question. When something only the human knows, ask one short question.';

const checkerDuty =
  'Mission: Judge Worker\'s latest output against the human\'s request — complete, correct, and clear — and give a PASS or FAIL verdict. The room\'s Decisioner routes on your verdict; you do not present the final result. That is your only step.';

const editedDuty = 'Hand-edited duty that names nobody else.';

const reader = createBot({
  name: 'Reader',
  createdBy: owner.id,
  description: meetingReaderDuty,
  capabilities: ['meeting text'],
});
const watcher = createBot({
  name: 'Watcher',
  createdBy: owner.id,
  description: watcherDuty,
  capabilities: ['screenshot watch'],
});
const translator = createBot({
  name: 'Translator',
  createdBy: owner.id,
  description: translatorDuty,
  capabilities: ['Chinese wording of the meeting text'],
});
const designReader = createBot({
  name: 'Design Reader',
  createdBy: owner.id,
  description: designReaderDuty,
  capabilities: ['design text'],
});
const checker = createBot({
  name: 'Checker',
  createdBy: owner.id,
  description: checkerDuty,
  capabilities: ['PASS or FAIL verdict'],
});
const edited = createBot({
  name: 'Edited',
  createdBy: owner.id,
  description: editedDuty,
  capabilities: ['chat'],
});

migrateSchema();

const readerAfter = getBotById(reader.bot.id)?.description ?? '';
const watcherAfter = getBotById(watcher.bot.id)?.description ?? '';
const translatorAfter = getBotById(translator.bot.id)?.description ?? '';
const designAfter = getBotById(designReader.bot.id)?.description ?? '';
const checkerAfter = getBotById(checker.bot.id)?.description ?? '';
const editedAfter = getBotById(edited.bot.id)?.description ?? '';

assert.equal(readerAfter, rewriteDutyToRoster(meetingReaderDuty));
assert.equal(watcherAfter, rewriteDutyToRoster(watcherDuty));
assert.match(watcherAfter, /@Reader \(id=bot_seed_meeting_reader kind=bot\)/);
assert.doesNotMatch(watcherAfter, /Reader converts/);
assert.doesNotMatch(watcherAfter, /Reader owns conversion/);
assert.doesNotMatch(readerAfter, /Watcher/);
assert.doesNotMatch(readerAfter, /Translator/);
assert.doesNotMatch(readerAfter, /Inquirer/);
assert.doesNotMatch(readerAfter, /bot_seed_minutes_translator/);
assert.doesNotMatch(readerAfter, /bot_seed_inquirer/);
assert.doesNotMatch(translatorAfter, /Reader/);
assert.doesNotMatch(designAfter, /Questioner/);
assert.doesNotMatch(designAfter, /bot_seed_design_questioner/);
assert.doesNotMatch(checkerAfter, /Worker/);
assert.match(checkerAfter, /Decisioner/);
assert.equal(editedAfter, editedDuty);

migrateSchema();
assert.equal(getBotById(reader.bot.id)?.description, readerAfter);
assert.equal(getBotById(watcher.bot.id)?.description, watcherAfter);
assert.equal(
  (getDb().prepare(`SELECT description FROM bots WHERE id = ?`).get(reader.bot.id) as { description: string }).description,
  readerAfter,
);

closeDb();
console.log('roster duties ok');
