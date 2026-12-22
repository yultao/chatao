import {
  CHAIN_FLOW_GRAPH,
  CHECK_FLOW_GRAPH,
  CHECK_FLOW_ID,
  COLLECT_FLOW_GRAPH,
  COLLECT_FLOW_ID,
  type FlowGraph,
} from '@chatao/protocol';
import { getDb } from './index.js';
import { rows } from './sql.js';

/**
 * Additive SQLite migrations for columns introduced after the initial schema.
 * Safe to call on every startup.
 */
export function migrateSchema(): void {
  migrateSeedIdRenames();
  migrateDesignerSeat();
  migrateSilentDuty();
  migrateBaotaoRecallDuty();
  migrateWatcherReaderHandoff();
  migrateMinutesSlimming();
  migrateMinutesInquirerDefault();
  migrateMinutesRemoveRegistrar();
  migrateRoomVisibilityColumn();
  migrateRoomAutoActPolicy();
  migrateRoomAutoExportColumn();
  migrateRoomFlows();
  migrateFlowImplToGraph();
  migrateSeededCollectGraph();
  migrateSeededCheckGraph();
  migrateBotAutoActColumn();
  migrateRetiredBotAutoActNever();
  migrateActiveInterlocutorsTable();
  migrateUserRoleColumn();
  migrateDropBotRoleColumn();
}

/**
 * Seed ids were renamed to match display names (2026-12-18): Glass/Devs/
 * Minutes/Specs rooms and Grammar/Concise/Enrich/Chinese/English/Tester/
 * Dispatcher/Reviewer/Designer bots (Interface designer renamed to Designer 2026-12-18). Existing databases rename
 * ids in place so history, memberships, sessions, and flow graphs survive.
 * Token values are unchanged; only token row ids move. Runs on every boot
 * (including CHATAO_SEED=0) and is a no-op once the old ids are gone. If
 * both the old and new id exist (e.g. an ancient retired `room_seed_glass`
 * or `bot_seed_tester` row beside the live one), that rename is skipped
 * and logged rather than merging or deleting either row.
 */
const SEED_ROOM_ID_RENAMES: ReadonlyArray<readonly [string, string]> = [
  ['room_seed_english', 'room_seed_glass'],
  ['room_seed_dev_team', 'room_seed_devs'],
  ['room_seed_doc_analysis', 'room_seed_minutes'],
  ['room_seed_review', 'room_seed_specs'],
];

const SEED_BOT_ID_RENAMES: ReadonlyArray<readonly [string, string]> = [
  ['bot_seed_proof', 'bot_seed_grammar'],
  ['bot_seed_clip', 'bot_seed_concise'],
  ['bot_seed_bloom', 'bot_seed_enrich'],
  ['bot_seed_han', 'bot_seed_chinese'],
  ['bot_seed_eng', 'bot_seed_english'],
  ['bot_seed_quality', 'bot_seed_tester'],
  ['bot_seed_dispatch', 'bot_seed_dispatcher'],
  ['bot_seed_review', 'bot_seed_reviewer'],
  ['bot_seed_interface', 'bot_seed_designer'],
  ['bot_seed_interface_designer', 'bot_seed_designer'],
];

const SEED_TOKEN_ID_RENAMES: ReadonlyArray<readonly [string, string]> = [
  ['tok_seed_proof', 'tok_seed_grammar'],
  ['tok_seed_clip', 'tok_seed_concise'],
  ['tok_seed_bloom', 'tok_seed_enrich'],
  ['tok_seed_han', 'tok_seed_chinese'],
  ['tok_seed_eng', 'tok_seed_english'],
  ['tok_seed_quality', 'tok_seed_tester'],
  ['tok_seed_dispatch', 'tok_seed_dispatcher'],
  ['tok_seed_review', 'tok_seed_reviewer'],
  ['tok_seed_interface', 'tok_seed_designer'],
  ['tok_seed_interface_designer', 'tok_seed_designer'],
];

function tableExists(name: string): boolean {
  const row = getDb()
    .prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(name) as { ok: number } | undefined;
  return Boolean(row);
}

function rowExists(table: string, column: string, value: string): boolean {
  if (!tableExists(table)) return false;
  const row = getDb()
    .prepare(`SELECT 1 AS ok FROM ${table} WHERE ${column} = ? LIMIT 1`)
    .get(value) as { ok: number } | undefined;
  return Boolean(row);
}

function updateIdColumn(
  table: string,
  column: string,
  from: string,
  to: string,
  extraWhere = '',
): void {
  if (!tableExists(table)) return;
  getDb()
    .prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ? ${extraWhere}`)
    .run(to, from);
}

/** Rewrite `oldId` mention tokens / JSON ids inside a text column. */
function rewriteIdInTextColumn(
  table: string,
  column: string,
  from: string,
  to: string,
): void {
  if (!tableExists(table)) return;
  const cols = rows<{ name: string }>(
    getDb().prepare(`PRAGMA table_info(${table})`).all(),
  );
  if (!cols.some((col) => col.name === column)) return;
  // Whole-token replace only: the character after the id must not extend
  // it (so bot_seed_review does not touch bot_seed_review_reader).
  const pattern = new RegExp(
    `(?<![A-Za-z0-9_])${from}(?![A-Za-z0-9_])`,
    'g',
  );
  const found = rows<{ id: string; value: string }>(
    getDb()
      .prepare(
        `SELECT id, ${column} AS value FROM ${table} WHERE ${column} LIKE ?`,
      )
      .all(`%${from}%`),
  );
  const update = getDb().prepare(
    `UPDATE ${table} SET ${column} = ? WHERE id = ?`,
  );
  for (const row of found) {
    if (typeof row.value !== 'string') continue;
    const next = row.value.replace(pattern, to);
    if (next !== row.value) update.run(next, row.id);
  }
}


/**
 * Two old ids can target the same new id (bot_seed_interface and
 * bot_seed_interface_designer both -> bot_seed_designer). If both rows
 * exist, keep only the later (newer) rename and leave the older row alone.
 */
function dedupeRenamesByTarget(
  renames: Array<readonly [string, string]>,
  kind: string,
): Array<readonly [string, string]> {
  const byTarget = new Map<string, readonly [string, string]>();
  for (const rename of renames) {
    const prior = byTarget.get(rename[1]);
    if (prior) {
      console.warn(
        `[chatao-server] seed ${kind} id rename skipped: both ${prior[0]} and ${rename[0]} target ${rename[1]}; keeping ${rename[0]}`,
      );
    }
    byTarget.set(rename[1], rename);
  }
  return [...byTarget.values()];
}

function migrateSeedIdRenames(): void {
  const db = getDb();
  // Decide up front which renames are safe: old row present, new absent.
  const roomRenames = SEED_ROOM_ID_RENAMES.filter(([from, to]) => {
    if (!rowExists('rooms', 'id', from)) return false;
    if (rowExists('rooms', 'id', to)) {
      console.warn(
        `[chatao-server] seed id rename skipped: both ${from} and ${to} exist; leaving both untouched`,
      );
      return false;
    }
    return true;
  });
  const botRenames = dedupeRenamesByTarget(SEED_BOT_ID_RENAMES.filter(([from, to]) => {
    if (!rowExists('bots', 'id', from)) return false;
    if (rowExists('bots', 'id', to)) {
      console.warn(
        `[chatao-server] seed id rename skipped: both ${from} and ${to} exist; leaving both untouched`,
      );
      return false;
    }
    return true;
  }), 'bot');
  const tokenRenames = dedupeRenamesByTarget(SEED_TOKEN_ID_RENAMES.filter(([from, to]) => {
    if (!rowExists('bot_tokens', 'id', from)) return false;
    if (rowExists('bot_tokens', 'id', to)) {
      console.warn(
        `[chatao-server] seed token id rename skipped: both ${from} and ${to} exist; leaving both untouched`,
      );
      return false;
    }
    return true;
  }), 'token');
  if (!roomRenames.length && !botRenames.length && !tokenRenames.length) {
    return;
  }

  // FKs are ON DELETE only (no ON UPDATE CASCADE), so rename inside one
  // transaction with foreign_keys off, then verify integrity before commit.
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN');
    for (const [from, to] of roomRenames) {
      updateIdColumn('room_members', 'room_id', from, to);
      updateIdColumn('messages', 'room_id', from, to);
      updateIdColumn('bot_sessions', 'room_id', from, to);
      updateIdColumn('room_active_interlocutors', 'room_id', from, to);
      updateIdColumn('message_mentions', 'mention_id', from, to, `AND mention_kind = 'room'`);
      updateIdColumn('rooms', 'id', from, to);
    }
    for (const [from, to] of botRenames) {
      updateIdColumn('room_members', 'actor_id', from, to, `AND actor_kind = 'bot'`);
      updateIdColumn('messages', 'sender_id', from, to, `AND sender_kind = 'bot'`);
      updateIdColumn('message_mentions', 'mention_id', from, to, `AND mention_kind = 'bot'`);
      updateIdColumn('bot_tokens', 'bot_id', from, to);
      updateIdColumn('bot_sessions', 'bot_id', from, to);
      updateIdColumn('room_active_interlocutors', 'bot_id', from, to);
      updateIdColumn('bot_reply_claims', 'bot_id', from, to);
      updateIdColumn('bots', 'id', from, to);
      // Flow graphs, stored mention tokens, and saved duties cite bot ids.
      rewriteIdInTextColumn('flows', 'graph_json', from, to);
      rewriteIdInTextColumn('messages', 'text', from, to);
      rewriteIdInTextColumn('bots', 'description', from, to);
      rewriteIdInTextColumn('rooms', 'bot_sequence_json', from, to);
    }
    for (const [from, to] of tokenRenames) {
      updateIdColumn('bot_tokens', 'id', from, to);
    }
    const violations = rows<Record<string, unknown>>(
      db.prepare(`PRAGMA foreign_key_check`).all(),
    );
    if (violations.length) {
      throw new Error(
        `seed id rename would break ${violations.length} foreign key(s); rolling back`,
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Transaction already closed.
    }
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
  const renamed = [...roomRenames, ...botRenames]
    .map(([from, to]) => `${from} -> ${to}`)
    .join(', ');
  console.log(`[chatao-server] renamed seed ids in place: ${renamed}`);
}

/**
 * Interface designer seat renamed to Designer (2026-12-18). The id rename
 * above moves bot_seed_interface_designer -> bot_seed_designer; this updates
 * the stored display name (seed is insert-only and will not rename an
 * existing row) and the exact seat phrase in saved duties. Only exact old
 * values are touched, so a hand-renamed bot is left alone. Idempotent.
 */
function migrateDesignerSeat(): void {
  if (!tableExists('bots')) return;
  const db = getDb();
  let changed = 0;
  changed += Number(
    db
      .prepare(
        `UPDATE bots SET name = 'Designer'
         WHERE id = 'bot_seed_designer' AND name = 'Interface designer'`,
      )
      .run().changes ?? 0,
  );
  changed += Number(
    db
      .prepare(
        `UPDATE bots SET description = replace(description, 'Interface designer', 'Designer')
         WHERE description LIKE '%Interface designer%'`,
      )
      .run().changes ?? 0,
  );
  changed += Number(
    db
      .prepare(
        `UPDATE bots SET description = replace(description, 'The interface designer.', 'The designer.')
         WHERE id = 'bot_seed_designer' AND description LIKE '%The interface designer.%'`,
      )
      .run().changes ?? 0,
  );
  if (tableExists('room_members')) {
    changed += Number(
      db
        .prepare(
          `UPDATE room_members SET display_name = 'Designer'
           WHERE actor_id = 'bot_seed_designer' AND actor_kind = 'bot'
             AND display_name = 'Interface designer'`,
        )
        .run().changes ?? 0,
    );
  }
  if (changed) {
    console.log('[chatao-server] renamed Interface designer seat to Designer');
  }
}

/**
 * No bot duty carries a [SILENT] instruction (Glass 2026-12-18, all bots
 * 2026-12-20): models appended the token to real replies. Seed duties
 * dropped the sentence, but saved duties are DB-owned, so strip the exact
 * seeded sentences from every bot's stored description. Idempotent; only
 * exact seeded text is removed/replaced, hand-edited duties are untouched,
 * the rest of the duty is preserved byte for byte.
 */
const SILENT_SENTENCES = [
  // Glass REPLY_FORMAT long form (Grammar/Concise/Enrich/Rephrase/Chinese/English).
  'If you have nothing useful to post after a wake, reply with exactly [SILENT] (runtime posts no chat message) — never post whitespace-only or instruction-about-empty-lines text.',
  // Glass Teacher short form.
  'If you have nothing useful to post after a wake, reply with exactly [SILENT] (runtime posts no chat message).',
  // Non-Glass seeded form (inline, without bullet/trailing sentence).
  'When you truly have nothing to add after a wake: reply with exactly [SILENT] and nothing else (runtime posts no chat message).',
] as const;

// Seeded bullet lines: keep the separable guidance, drop the token clause.
const SILENT_LINE_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  [
    '* When you truly have nothing to add after a wake: reply with exactly [SILENT] and nothing else (runtime posts no chat message). Never post blank-only replies or text that only describes empty lines.',
    '* Never post blank-only replies or text that only describes empty lines.',
  ],
  [
    '* When you truly have nothing to add after a wake: reply with exactly [SILENT] and nothing else (runtime posts no chat message). Never use [SILENT] to skip a required stage output.',
    '* Never skip a required stage output.',
  ],
  [
    '* When you truly have nothing to add after a wake: reply with exactly [SILENT] and nothing else (runtime posts no chat message). Never use [SILENT] to skip a required output.',
    '* Never skip a required output.',
  ],
];

function stripSilentSentences(description: string): string {
  let next = description;
  for (const [from, to] of SILENT_LINE_REPLACEMENTS) {
    next = next.split(from).join(to);
  }
  for (const sentence of SILENT_SENTENCES) {
    // Mid/end of duty: the sentence follows a space separator.
    next = next.split(` ${sentence}`).join('');
    // Start of duty: sentence plus its trailing separator space.
    if (next.startsWith(`${sentence} `)) {
      next = next.slice(sentence.length + 1);
    } else if (next === sentence) {
      next = '';
    }
    // Bullet line holding only the sentence.
    next = next.split(`* ${sentence}\n`).join('');
    if (next.endsWith(`* ${sentence}`)) {
      next = next.slice(0, -(`* ${sentence}`.length)).replace(/\n$/, '');
    }
  }
  return next;
}

function migrateSilentDuty(): void {
  if (!tableExists('bots')) return;
  const cols = rows<{ name: string }>(
    getDb().prepare(`PRAGMA table_info(bots)`).all(),
  );
  if (!cols.some((col) => col.name === 'description')) return;
  const found = rows<{ id: string; description: string | null }>(
    getDb()
      .prepare(
        `SELECT id, description FROM bots WHERE description LIKE '%[SILENT]%'`,
      )
      .all(),
  );
  const update = getDb().prepare(
    `UPDATE bots SET description = ? WHERE id = ?`,
  );
  let stripped = 0;
  for (const row of found) {
    if (typeof row.description !== 'string') continue;
    const next = stripSilentSentences(row.description);
    if (next !== row.description) {
      update.run(next, row.id);
      stripped += 1;
    }
  }
  if (stripped) {
    console.log(
      `[chatao-server] removed [SILENT] instruction from ${stripped} bot dut${stripped === 1 ? 'y' : 'ies'}`,
    );
  }
}

/**
 * Baotao becomes the recall bot (2026-12-20): its model is agentao's
 * projects agent (start-all defaults), and Robotao is a single-bot room
 * George just asks in, so Baotao replies always under a `decide` room.
 * Seed is insert-only, so existing DBs are updated here — but only rows
 * still holding the exact old seed values. A duty/policy George edited
 * himself is left alone. Keep the duty text in sync with
 * seed/data/bots/baotao.md.
 */
const BAOTAO_RECALL_DUTY =
  "You are Baotao, George's recall bot （回忆）. You answer from George's own archive — past decisions, discussions, and projects across rooms and time — retrieved for you from his contextao knowledge base. Ground every claim about George's past in the retrieved archive material and cite the source file for each fact. If the archive does not contain the answer, say so plainly instead of guessing. Clearly distinguish archive facts from general knowledge, and never invent citations, dates, or decisions. Answer in the language George asked in.";

function migrateBaotaoRecallDuty(): void {
  if (!tableExists('bots')) return;
  const db = getDb();
  let changed = 0;
  changed += Number(
    db
      .prepare(
        `UPDATE bots SET description = ?
         WHERE id = 'bot_seed_baotao'
           AND description = 'A chat bot with no shell and no browser.'`,
      )
      .run(BAOTAO_RECALL_DUTY).changes ?? 0,
  );
  const botCols = rows<{ name: string }>(db.prepare(`PRAGMA table_info(bots)`).all());
  if (botCols.some((col) => col.name === 'auto_act')) {
    changed += Number(
      db
        .prepare(
          `UPDATE bots SET auto_act = 'always'
           WHERE id = 'bot_seed_baotao' AND auto_act = 'mention'`,
        )
        .run().changes ?? 0,
    );
  }
  if (tableExists('rooms')) {
    const roomCols = rows<{ name: string }>(db.prepare(`PRAGMA table_info(rooms)`).all());
    if (roomCols.some((col) => col.name === 'auto_act_policy')) {
      changed += Number(
        db
          .prepare(
            `UPDATE rooms SET auto_act_policy = 'decide'
             WHERE id = 'room_seed_robotao' AND auto_act_policy = 'mention'`,
          )
          .run().changes ?? 0,
      );
    }
  }
  if (changed) {
    console.log('[chatao-server] Baotao recall duty/policy applied to existing seed rows');
  }
}

/**
 * Watcher becomes a thin sensor (2026-12-21, George's choice):
 * Watcher posts filenames + bare full paths + @Reader (images
 * render once, there); Reader converts, posts transcript text
 * only (no paths), and hands off. Seed is insert-only, so
 * existing DBs get the duty update here — exact seeded sentences
 * only; a duty George edited himself keeps his wording (a
 * sentence he rewrote simply does not match). Keep in sync with
 * seed/data/bots/meeting-reader.md and seed/data/bots/watcher.md.
 */
const WATCHER_READER_DUTY_REPLACEMENTS: ReadonlyArray<
  readonly [string, string, string]
> = [
  ['bot_seed_meeting_reader', 'Input. A caption screenshot, a path to one, a transcript, or a folder path.', 'Input. A caption screenshot, a path to one, a transcript, a folder path, or a Watcher hint naming new screenshots with their full paths.'],
  ['bot_seed_meeting_reader', 'Post the converted text in that same filename order. Then hand off by the size rule in the split skill.', 'For a Watcher hint, read exactly the named screenshot paths. Post the converted text in that same filename order — transcript text only, with no file paths in your message: the screenshots already rendered once in Watcher\'s hint, and a path from you would render them again. A short header naming the count or filenames is fine. Then hand off by the size rule in the split skill.'],
  ['bot_seed_watcher', 'Output. The meeting as text. Screenshots are batched after a 30-second quiet period, converted to transcript text in filename order, and posted to Minutes. Then hand off exactly like Reader: mention Interpreter, Registrar, Tracker, Inquirer, and Translator with the same structured mention: @Interpreter (id=bot_seed_interpreter kind=bot), @Registrar (id=bot_seed_registrar kind=bot), @Tracker (id=bot_seed_tracker kind=bot), @Inquirer (id=bot_seed_inquirer kind=bot), and @Translator (id=bot_seed_minutes_translator kind=bot).', 'Output. One hint to Minutes per batch: screenshots are batched after a 10-second quiet period, then Watcher posts the count and filenames, each full path on its own bare line (the screenshots render once, in this message), and a structured mention of Reader: @Reader (id=bot_seed_meeting_reader kind=bot). Reader converts and hands off; Watcher runs no model and posts no transcript.'],
  ['bot_seed_watcher', 'Duty. Watch, convert, post, hand off. Already-processed screenshots are never reposted. Screenshots already in the folder on first run are baselined, not posted. A conversion failure posts one short note naming the files. In chat Watcher is mention-only: when mentioned, reply with a short status report (watched folder, pending count, last action). Reader still owns manually sent screenshots, folder paths, and asking the human; Watcher never asks the human.', 'Duty. Watch and hand to Reader. Already-handed-off screenshots are never reposted. Screenshots already in the folder on first run are baselined, not posted. In chat Watcher is mention-only: when mentioned, reply with a short status report (watched folder, pending count, last action). Reader owns conversion, manually sent screenshots, folder paths, and asking the human; Watcher never asks the human.'],
  ['bot_seed_watcher', '* Speak when mentioned (status) or when a screenshot batch is ready (transcript + handoff).', '* Speak when mentioned (status) or when a screenshot batch is ready (hint + @Reader).'],
];

function migrateWatcherReaderHandoff(): void {
  if (!tableExists('bots')) return;
  const cols = rows<{ name: string }>(
    getDb().prepare(`PRAGMA table_info(bots)`).all(),
  );
  if (!cols.some((col) => col.name === 'description')) return;
  const select = getDb().prepare(
    `SELECT description FROM bots WHERE id = ?`,
  );
  const update = getDb().prepare(
    `UPDATE bots SET description = ? WHERE id = ?`,
  );
  let changed = 0;
  for (const botId of ['bot_seed_meeting_reader', 'bot_seed_watcher']) {
    const row = select.get(botId) as
      | { description: string | null }
      | undefined;
    if (!row || typeof row.description !== 'string') continue;
    let description = row.description;
    for (const [id, from, to] of WATCHER_READER_DUTY_REPLACEMENTS) {
      if (id !== botId || !description.includes(from)) continue;
      description = description.split(from).join(to);
      changed += 1;
    }
    if (description !== row.description) update.run(description, botId);
  }
  if (changed) {
    console.log(
      '[chatao-server] Watcher→Reader handoff duty applied to existing seed rows',
    );
  }
}

/**
 * Minutes slimming (2026-12-21, George's choice): Reader hands off
 * to Registrar + Translator only. Registrar merges Tracker — one
 * message, Decisions + Commitments sections. Inquirer stays in
 * Minutes but is not named by default; the human @-mentions it
 * when wanted, room history as context. Interpreter and Tracker
 * are removed (seed files/membership gone; existing DB rows are
 * deleted below only when solely in Minutes as seeded and not in
 * any flow graph — message history keeps sender_display_name).
 * Seed is insert-only, so existing DBs get duty updates here —
 * exact seeded sentences only; hand-edited wording is preserved.
 * Keep in sync with seed/data/bots/{meeting-reader,inquirer,
 * minutes-translator}.md (registrar.md removed 2026-12-21, see
 * migrateMinutesRemoveRegistrar).
 */
const MINUTES_SLIMMING_DUTY_REPLACEMENTS: ReadonlyArray<
  readonly [string, string, string]
> = [
  ['bot_seed_meeting_reader', '* The human addresses Reader. Only Reader asks the human. Interpreter, Registrar, Tracker, Inquirer, and Translator never address the human.', '* The human addresses Reader. Only Reader asks the human. Registrar, Translator, and Inquirer never address the human.'],
  ['bot_seed_meeting_reader', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What it means belongs to Interpreter. What was decided belongs to Registrar. Who committed to what belongs to Tracker. What to ask now belongs to Inquirer. The Chinese wording belongs to Translator.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What was decided and who committed to what belong to Registrar. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer, only when the human @-mentions it.'],
  ['bot_seed_meeting_reader', '* After the meeting text is ready, Reader names Interpreter, Registrar, Tracker, Inquirer, and Translator. They read the room text or the files. Translator writes that text in Chinese. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Registrar and Translator only. They read the room text or the files. Translator writes that text in Chinese. Inquirer is not named by default; it speaks only when the human @-mentions it, using the room history as context. No turn order. No Archivist.'],
  ['bot_seed_registrar', '* The human addresses Reader. Only Reader asks the human. Interpreter, Registrar, Tracker, Inquirer, and Translator never address the human.', '* The human addresses Reader. Only Reader asks the human. Registrar, Translator, and Inquirer never address the human.'],
  ['bot_seed_registrar', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What it means belongs to Interpreter. What was decided belongs to Registrar. Who committed to what belongs to Tracker. What to ask now belongs to Inquirer. The Chinese wording belongs to Translator.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What was decided and who committed to what belong to Registrar. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer, only when the human @-mentions it.'],
  ['bot_seed_registrar', '* After the meeting text is ready, Reader names Interpreter, Registrar, Tracker, Inquirer, and Translator. They read the room text or the files. Translator writes that text in Chinese. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Registrar and Translator only. They read the room text or the files. Translator writes that text in Chinese. Inquirer is not named by default; it speaks only when the human @-mentions it, using the room history as context. No turn order. No Archivist.'],
  ['bot_seed_minutes_translator', '* The human addresses Reader. Only Reader asks the human. Interpreter, Registrar, Tracker, Inquirer, and Translator never address the human.', '* The human addresses Reader. Only Reader asks the human. Registrar, Translator, and Inquirer never address the human.'],
  ['bot_seed_minutes_translator', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What it means belongs to Interpreter. What was decided belongs to Registrar. Who committed to what belongs to Tracker. What to ask now belongs to Inquirer. The Chinese wording belongs to Translator.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What was decided and who committed to what belong to Registrar. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer, only when the human @-mentions it.'],
  ['bot_seed_minutes_translator', '* After the meeting text is ready, Reader names Interpreter, Registrar, Tracker, Inquirer, and Translator. They read the room text or the files. Translator writes that text in Chinese. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Registrar and Translator only. They read the room text or the files. Translator writes that text in Chinese. Inquirer is not named by default; it speaks only when the human @-mentions it, using the room history as context. No turn order. No Archivist.'],
  ['bot_seed_inquirer', '* The human addresses Reader. Only Reader asks the human. Interpreter, Registrar, Tracker, Inquirer, and Translator never address the human.', '* The human addresses Reader. Only Reader asks the human. Registrar, Translator, and Inquirer never address the human.'],
  ['bot_seed_inquirer', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What it means belongs to Interpreter. What was decided belongs to Registrar. Who committed to what belongs to Tracker. What to ask now belongs to Inquirer. The Chinese wording belongs to Translator.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What was decided and who committed to what belong to Registrar. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer, only when the human @-mentions it.'],
  ['bot_seed_inquirer', '* After the meeting text is ready, Reader names Interpreter, Registrar, Tracker, Inquirer, and Translator. They read the room text or the files. Translator writes that text in Chinese. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Registrar and Translator only. They read the room text or the files. Translator writes that text in Chinese. Inquirer is not named by default; it speaks only when the human @-mentions it, using the room history as context. No turn order. No Archivist.'],
  ['bot_seed_meeting_reader', 'mention Interpreter, Registrar, Tracker, Inquirer, and Translator with the same structured mention: @Interpreter (id=bot_seed_interpreter kind=bot), @Registrar (id=bot_seed_registrar kind=bot), @Tracker (id=bot_seed_tracker kind=bot), @Inquirer (id=bot_seed_inquirer kind=bot), and @Translator (id=bot_seed_minutes_translator kind=bot).', 'mention Registrar and Translator only, with the same structured mention: @Registrar (id=bot_seed_registrar kind=bot) and @Translator (id=bot_seed_minutes_translator kind=bot).'],
  ['bot_seed_registrar', 'Who. Registrar in Minutes. They record what was decided.', 'Who. Registrar in Minutes. They record what was decided and who committed to what.'],
  ['bot_seed_registrar', 'Output. The decisions: what was agreed, and what was left open.', 'Output. One message with two sections: Decisions — what was agreed, and what was left open; Commitments — each person, and what they took on.'],
  ['bot_seed_registrar', 'Documents. The decisions.', 'Documents. The decisions and the commitments.'],
  ['bot_seed_registrar', 'Duty. Record what was decided. A commitment with a person attached is not your record.', 'Duty. Record what was decided and who committed to what, in one message with a Decisions section and a Commitments section.'],
  ['bot_seed_registrar', 'Own what was decided.', 'Own what was decided and who committed to what.'],
  ['bot_seed_minutes_translator', 'Do not decide what the meeting means, what was decided, who committed to what, or what to ask.', 'Do not decide what was decided or who committed to what.'],
];

const MINUTES_REMOVED_BOT_IDS = ['bot_seed_interpreter', 'bot_seed_tracker'];

function migrateMinutesSlimming(): void {
  if (!tableExists('bots')) return;
  const db = getDb();
  const cols = rows<{ name: string }>(
    db.prepare(`PRAGMA table_info(bots)`).all(),
  );
  if (cols.some((col) => col.name === 'description')) {
    const select = db.prepare(`SELECT description FROM bots WHERE id = ?`);
    const update = db.prepare(`UPDATE bots SET description = ? WHERE id = ?`);
    let changed = 0;
    const botIds = [
      ...new Set(MINUTES_SLIMMING_DUTY_REPLACEMENTS.map(([id]) => id)),
    ];
    for (const botId of botIds) {
      const row = select.get(botId) as
        | { description: string | null }
        | undefined;
      if (!row || typeof row.description !== 'string') continue;
      let description = row.description;
      for (const [id, from, to] of MINUTES_SLIMMING_DUTY_REPLACEMENTS) {
        if (id !== botId || !description.includes(from)) continue;
        description = description.split(from).join(to);
        changed += 1;
      }
      if (description !== row.description) update.run(description, botId);
    }
    if (changed) {
      console.log(
        '[chatao-server] Minutes slimming duty applied to existing seed rows',
      );
    }
  }

  // Remove Interpreter/Tracker: only when solely in Minutes (or
  // nowhere) and absent from every flow graph. A bot George moved
  // into another room or a flow is left completely alone.
  for (const botId of MINUTES_REMOVED_BOT_IDS) {
    removeSeedBotIfMinutesOnly(botId, 'Minutes slimming');
  }
}

/**
 * Delete a retired seed bot row only when it is solely in Minutes
 * (or nowhere) and absent from every flow graph. A bot George
 * moved into another room or a flow is left completely alone.
 * Message history survives (sender_display_name is kept).
 */
function removeSeedBotIfMinutesOnly(botId: string, label: string): void {
  const db = getDb();
  const bot = db.prepare(`SELECT id FROM bots WHERE id = ?`).get(botId);
  if (!bot) return;
  if (tableExists('flows')) {
    const inFlow = db
      .prepare(`SELECT id FROM flows WHERE graph_json LIKE ? LIMIT 1`)
      .get(`%${botId}%`);
    if (inFlow) return;
  }
  if (tableExists('room_members')) {
    const other = db
      .prepare(
        `SELECT room_id FROM room_members
         WHERE actor_id = ? AND actor_kind = 'bot'
           AND room_id != 'room_seed_minutes' LIMIT 1`,
      )
      .get(botId);
    if (other) return;
    db.prepare(
      `DELETE FROM room_members WHERE actor_id = ? AND actor_kind = 'bot'`,
    ).run(botId);
  }
  if (tableExists('bot_reply_claims')) {
    db.prepare(`DELETE FROM bot_reply_claims WHERE bot_id = ?`).run(botId);
  }
  // bot_tokens / bot_sessions / room_active_interlocutors cascade.
  db.prepare(`DELETE FROM bots WHERE id = ?`).run(botId);
  console.log(`[chatao-server] ${label} removed ${botId}`);
}

/**
 * Minutes Inquirer default-run (2026-12-21, George's correction):
 * he wants questions proposed from the transcript immediately, so
 * Reader hands off to Registrar + Translator + Inquirer. Runs
 * after migrateMinutesSlimming, and carries replacements for both
 * prior wordings — pre-slimming five-bot and post-slimming
 * manual-Inquirer — so a DB at either state lands on the same
 * duty. Exact seeded sentences only; hand-edited wording is
 * preserved. Keep in sync with seed/data/bots/{meeting-reader,
 * inquirer,minutes-translator}.md (registrar.md removed
 * 2026-12-21, see migrateMinutesRemoveRegistrar).
 */
const MINUTES_INQUIRER_DEFAULT_DUTY_REPLACEMENTS: ReadonlyArray<
  readonly [string, string, string]
> = [
  ['bot_seed_meeting_reader', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What it means belongs to Interpreter. What was decided belongs to Registrar. Who committed to what belongs to Tracker. What to ask now belongs to Inquirer. The Chinese wording belongs to Translator.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What was decided and who committed to what belong to Registrar. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.'],
  ['bot_seed_meeting_reader', 'What to ask now belongs to Inquirer, only when the human @-mentions it.', 'What to ask now belongs to Inquirer.'],
  ['bot_seed_meeting_reader', '* After the meeting text is ready, Reader names Interpreter, Registrar, Tracker, Inquirer, and Translator. They read the room text or the files. Translator writes that text in Chinese. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Registrar, Translator, and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_meeting_reader', '* After the meeting text is ready, Reader names Registrar and Translator only. They read the room text or the files. Translator writes that text in Chinese. Inquirer is not named by default; it speaks only when the human @-mentions it, using the room history as context. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Registrar, Translator, and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_registrar', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What it means belongs to Interpreter. What was decided belongs to Registrar. Who committed to what belongs to Tracker. What to ask now belongs to Inquirer. The Chinese wording belongs to Translator.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What was decided and who committed to what belong to Registrar. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.'],
  ['bot_seed_registrar', 'What to ask now belongs to Inquirer, only when the human @-mentions it.', 'What to ask now belongs to Inquirer.'],
  ['bot_seed_registrar', '* After the meeting text is ready, Reader names Interpreter, Registrar, Tracker, Inquirer, and Translator. They read the room text or the files. Translator writes that text in Chinese. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Registrar, Translator, and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_registrar', '* After the meeting text is ready, Reader names Registrar and Translator only. They read the room text or the files. Translator writes that text in Chinese. Inquirer is not named by default; it speaks only when the human @-mentions it, using the room history as context. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Registrar, Translator, and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_minutes_translator', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What it means belongs to Interpreter. What was decided belongs to Registrar. Who committed to what belongs to Tracker. What to ask now belongs to Inquirer. The Chinese wording belongs to Translator.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What was decided and who committed to what belong to Registrar. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.'],
  ['bot_seed_minutes_translator', 'What to ask now belongs to Inquirer, only when the human @-mentions it.', 'What to ask now belongs to Inquirer.'],
  ['bot_seed_minutes_translator', '* After the meeting text is ready, Reader names Interpreter, Registrar, Tracker, Inquirer, and Translator. They read the room text or the files. Translator writes that text in Chinese. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Registrar, Translator, and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_minutes_translator', '* After the meeting text is ready, Reader names Registrar and Translator only. They read the room text or the files. Translator writes that text in Chinese. Inquirer is not named by default; it speaks only when the human @-mentions it, using the room history as context. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Registrar, Translator, and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_inquirer', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What it means belongs to Interpreter. What was decided belongs to Registrar. Who committed to what belongs to Tracker. What to ask now belongs to Inquirer. The Chinese wording belongs to Translator.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What was decided and who committed to what belong to Registrar. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.'],
  ['bot_seed_inquirer', 'What to ask now belongs to Inquirer, only when the human @-mentions it.', 'What to ask now belongs to Inquirer.'],
  ['bot_seed_inquirer', '* After the meeting text is ready, Reader names Interpreter, Registrar, Tracker, Inquirer, and Translator. They read the room text or the files. Translator writes that text in Chinese. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Registrar, Translator, and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_inquirer', '* After the meeting text is ready, Reader names Registrar and Translator only. They read the room text or the files. Translator writes that text in Chinese. Inquirer is not named by default; it speaks only when the human @-mentions it, using the room history as context. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Registrar, Translator, and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_meeting_reader', 'mention Interpreter, Registrar, Tracker, Inquirer, and Translator with the same structured mention: @Interpreter (id=bot_seed_interpreter kind=bot), @Registrar (id=bot_seed_registrar kind=bot), @Tracker (id=bot_seed_tracker kind=bot), @Inquirer (id=bot_seed_inquirer kind=bot), and @Translator (id=bot_seed_minutes_translator kind=bot). Translator translates the meeting text into Chinese.', 'mention Registrar, Translator, and Inquirer, with the same structured mention: @Registrar (id=bot_seed_registrar kind=bot), @Translator (id=bot_seed_minutes_translator kind=bot), and @Inquirer (id=bot_seed_inquirer kind=bot). Translator translates the meeting text into Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text.'],
  ['bot_seed_meeting_reader', 'mention Registrar and Translator only, with the same structured mention: @Registrar (id=bot_seed_registrar kind=bot) and @Translator (id=bot_seed_minutes_translator kind=bot). Translator translates the meeting text into Chinese.', 'mention Registrar, Translator, and Inquirer, with the same structured mention: @Registrar (id=bot_seed_registrar kind=bot), @Translator (id=bot_seed_minutes_translator kind=bot), and @Inquirer (id=bot_seed_inquirer kind=bot). Translator translates the meeting text into Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text.'],
  ['bot_seed_inquirer', 'Who. Inquirer in Minutes. They say what to ask now.', 'Who. Inquirer in Minutes. They immediately say what to ask now, as soon as Reader hands off the meeting text.'],
  ['bot_seed_inquirer', 'Duty. Say what to ask now.', 'Duty. Immediately say what to ask now, from the transcript Reader just posted.'],
];

function migrateMinutesInquirerDefault(): void {
  if (!tableExists('bots')) return;
  const db = getDb();
  const cols = rows<{ name: string }>(
    db.prepare(`PRAGMA table_info(bots)`).all(),
  );
  if (!cols.some((col) => col.name === 'description')) return;
  const select = db.prepare(`SELECT description FROM bots WHERE id = ?`);
  const update = db.prepare(`UPDATE bots SET description = ? WHERE id = ?`);
  let changed = 0;
  const botIds = [
    ...new Set(MINUTES_INQUIRER_DEFAULT_DUTY_REPLACEMENTS.map(([id]) => id)),
  ];
  for (const botId of botIds) {
    const row = select.get(botId) as
      | { description: string | null }
      | undefined;
    if (!row || typeof row.description !== 'string') continue;
    let description = row.description;
    for (const [id, from, to] of MINUTES_INQUIRER_DEFAULT_DUTY_REPLACEMENTS) {
      if (id !== botId || !description.includes(from)) continue;
      description = description.split(from).join(to);
      changed += 1;
    }
    if (description !== row.description) update.run(description, botId);
  }
  if (changed) {
    console.log(
      '[chatao-server] Minutes Inquirer default-run duty applied to existing seed rows',
    );
  }
}


/**
 * Minutes Registrar removal (2026-12-21, George's choice):
 * Registrar mostly posted "none recorded" on transcript
 * fragments, so it is removed entirely. Reader hands off to
 * Translator + Inquirer only; decisions/commitments belong to
 * nobody. Runs after migrateMinutesInquirerDefault, and carries
 * replacements for every prior wording — pre-slimming five-bot,
 * post-slimming manual-Inquirer, and Inquirer-default — so a DB
 * at any of those states lands on the same duty. Exact seeded
 * sentences only; hand-edited wording is preserved. The
 * Registrar DB row is deleted only when solely in Minutes as
 * seeded and not in any flow graph (message history keeps
 * sender_display_name). Keep in sync with
 * seed/data/bots/{meeting-reader,inquirer,minutes-translator}.md.
 */
const MINUTES_REMOVE_REGISTRAR_DUTY_REPLACEMENTS: ReadonlyArray<
  readonly [string, string, string]
> = [
  ['bot_seed_meeting_reader', '* The human addresses Reader. Only Reader asks the human. Interpreter, Registrar, Tracker, Inquirer, and Translator never address the human.', '* The human addresses Reader. Only Reader asks the human. Translator and Inquirer never address the human.'],
  ['bot_seed_meeting_reader', '* The human addresses Reader. Only Reader asks the human. Registrar, Translator, and Inquirer never address the human.', '* The human addresses Reader. Only Reader asks the human. Translator and Inquirer never address the human.'],
  ['bot_seed_meeting_reader', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What it means belongs to Interpreter. What was decided belongs to Registrar. Who committed to what belongs to Tracker. What to ask now belongs to Inquirer. The Chinese wording belongs to Translator.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.'],
  ['bot_seed_meeting_reader', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What was decided and who committed to what belong to Registrar. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer, only when the human @-mentions it.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.'],
  ['bot_seed_meeting_reader', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What was decided and who committed to what belong to Registrar. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.'],
  ['bot_seed_meeting_reader', '* After the meeting text is ready, Reader names Interpreter, Registrar, Tracker, Inquirer, and Translator. They read the room text or the files. Translator writes that text in Chinese. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Translator and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_meeting_reader', '* After the meeting text is ready, Reader names Registrar and Translator only. They read the room text or the files. Translator writes that text in Chinese. Inquirer is not named by default; it speaks only when the human @-mentions it, using the room history as context. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Translator and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_meeting_reader', '* After the meeting text is ready, Reader names Registrar, Translator, and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Translator and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_minutes_translator', '* The human addresses Reader. Only Reader asks the human. Interpreter, Registrar, Tracker, Inquirer, and Translator never address the human.', '* The human addresses Reader. Only Reader asks the human. Translator and Inquirer never address the human.'],
  ['bot_seed_minutes_translator', '* The human addresses Reader. Only Reader asks the human. Registrar, Translator, and Inquirer never address the human.', '* The human addresses Reader. Only Reader asks the human. Translator and Inquirer never address the human.'],
  ['bot_seed_minutes_translator', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What it means belongs to Interpreter. What was decided belongs to Registrar. Who committed to what belongs to Tracker. What to ask now belongs to Inquirer. The Chinese wording belongs to Translator.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.'],
  ['bot_seed_minutes_translator', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What was decided and who committed to what belong to Registrar. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer, only when the human @-mentions it.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.'],
  ['bot_seed_minutes_translator', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What was decided and who committed to what belong to Registrar. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.'],
  ['bot_seed_minutes_translator', '* After the meeting text is ready, Reader names Interpreter, Registrar, Tracker, Inquirer, and Translator. They read the room text or the files. Translator writes that text in Chinese. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Translator and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_minutes_translator', '* After the meeting text is ready, Reader names Registrar and Translator only. They read the room text or the files. Translator writes that text in Chinese. Inquirer is not named by default; it speaks only when the human @-mentions it, using the room history as context. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Translator and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_minutes_translator', '* After the meeting text is ready, Reader names Registrar, Translator, and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Translator and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_inquirer', '* The human addresses Reader. Only Reader asks the human. Interpreter, Registrar, Tracker, Inquirer, and Translator never address the human.', '* The human addresses Reader. Only Reader asks the human. Translator and Inquirer never address the human.'],
  ['bot_seed_inquirer', '* The human addresses Reader. Only Reader asks the human. Registrar, Translator, and Inquirer never address the human.', '* The human addresses Reader. Only Reader asks the human. Translator and Inquirer never address the human.'],
  ['bot_seed_inquirer', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What it means belongs to Interpreter. What was decided belongs to Registrar. Who committed to what belongs to Tracker. What to ask now belongs to Inquirer. The Chinese wording belongs to Translator.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.'],
  ['bot_seed_inquirer', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What was decided and who committed to what belong to Registrar. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer, only when the human @-mentions it.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.'],
  ['bot_seed_inquirer', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. What was decided and who committed to what belong to Registrar. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.', '* When a role needs a judgment it does not own, it @-mentions the role that owns it. The meeting text belongs to Reader. The Chinese wording belongs to Translator. What to ask now belongs to Inquirer.'],
  ['bot_seed_inquirer', '* After the meeting text is ready, Reader names Interpreter, Registrar, Tracker, Inquirer, and Translator. They read the room text or the files. Translator writes that text in Chinese. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Translator and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_inquirer', '* After the meeting text is ready, Reader names Registrar and Translator only. They read the room text or the files. Translator writes that text in Chinese. Inquirer is not named by default; it speaks only when the human @-mentions it, using the room history as context. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Translator and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_inquirer', '* After the meeting text is ready, Reader names Registrar, Translator, and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.', '* After the meeting text is ready, Reader names Translator and Inquirer. They read the room text or the files. Translator writes that text in Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text. No turn order. No Archivist.'],
  ['bot_seed_meeting_reader', 'mention Interpreter, Registrar, Tracker, Inquirer, and Translator with the same structured mention: @Interpreter (id=bot_seed_interpreter kind=bot), @Registrar (id=bot_seed_registrar kind=bot), @Tracker (id=bot_seed_tracker kind=bot), @Inquirer (id=bot_seed_inquirer kind=bot), and @Translator (id=bot_seed_minutes_translator kind=bot). Translator translates the meeting text into Chinese.', 'mention Translator and Inquirer, with the same structured mention: @Translator (id=bot_seed_minutes_translator kind=bot) and @Inquirer (id=bot_seed_inquirer kind=bot). Translator translates the meeting text into Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text.'],
  ['bot_seed_meeting_reader', 'mention Registrar and Translator only, with the same structured mention: @Registrar (id=bot_seed_registrar kind=bot) and @Translator (id=bot_seed_minutes_translator kind=bot). Translator translates the meeting text into Chinese.', 'mention Translator and Inquirer, with the same structured mention: @Translator (id=bot_seed_minutes_translator kind=bot) and @Inquirer (id=bot_seed_inquirer kind=bot). Translator translates the meeting text into Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text.'],
  ['bot_seed_meeting_reader', 'mention Registrar, Translator, and Inquirer, with the same structured mention: @Registrar (id=bot_seed_registrar kind=bot), @Translator (id=bot_seed_minutes_translator kind=bot), and @Inquirer (id=bot_seed_inquirer kind=bot). Translator translates the meeting text into Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text.', 'mention Translator and Inquirer, with the same structured mention: @Translator (id=bot_seed_minutes_translator kind=bot) and @Inquirer (id=bot_seed_inquirer kind=bot). Translator translates the meeting text into Chinese. Inquirer immediately proposes the questions worth asking now, grounded in that text.'],
  ['bot_seed_minutes_translator', 'Do not decide what the meeting means, what was decided, who committed to what, or what to ask. ', ''],
  ['bot_seed_minutes_translator', 'Do not decide what was decided or who committed to what. ', ''],
];

function migrateMinutesRemoveRegistrar(): void {
  if (!tableExists('bots')) return;
  const db = getDb();
  const cols = rows<{ name: string }>(
    db.prepare(`PRAGMA table_info(bots)`).all(),
  );
  if (cols.some((col) => col.name === 'description')) {
    const select = db.prepare(`SELECT description FROM bots WHERE id = ?`);
    const update = db.prepare(`UPDATE bots SET description = ? WHERE id = ?`);
    let changed = 0;
    const botIds = [
      ...new Set(MINUTES_REMOVE_REGISTRAR_DUTY_REPLACEMENTS.map(([id]) => id)),
    ];
    for (const botId of botIds) {
      const row = select.get(botId) as
        | { description: string | null }
        | undefined;
      if (!row || typeof row.description !== 'string') continue;
      let description = row.description;
      for (const [id, from, to] of MINUTES_REMOVE_REGISTRAR_DUTY_REPLACEMENTS) {
        if (id !== botId || !description.includes(from)) continue;
        description = description.split(from).join(to);
        changed += 1;
      }
      if (description !== row.description) update.run(description, botId);
    }
    if (changed) {
      console.log(
        '[chatao-server] Minutes Registrar removal duty applied to existing seed rows',
      );
    }
  }
  removeSeedBotIfMinutesOnly('bot_seed_registrar', 'Minutes Registrar removal');
}

/**
 * Reusable flows. A room stores `flow_id` only (NULL = no flow).
 * A leftover ordered `bot_sequence_json` becomes a graph flow, then the
 * column is dropped. The Chain room gets the seeded Chain graph.
 */
function migrateRoomFlows(): void {
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS flows (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      graph_json TEXT NOT NULL,
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(rooms)`).all());
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('flow_id')) {
    getDb().exec(
      `ALTER TABLE rooms ADD COLUMN flow_id TEXT REFERENCES flows(id) ON DELETE SET NULL`,
    );
  }
  if (!names.has('bot_sequence_json')) {
    forceMentionOnFlowRooms();
    return;
  }

  const legacy = rows<Record<string, unknown>>(
    getDb()
      .prepare(
        `SELECT id, name, created_by, bot_sequence_json, flow_id FROM rooms`,
      )
      .all(),
  );
  const insert = getDb().prepare(
    `INSERT INTO flows (id, name, graph_json, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO NOTHING`,
  );
  const assign = getDb().prepare(
    `UPDATE rooms
     SET flow_id = ?, auto_act_policy = 'mention'
     WHERE id = ? AND flow_id IS NULL`,
  );
  const now = new Date().toISOString();
  for (const room of legacy) {
    if (room.flow_id) continue;
    const ids = legacyBotSequence(room.bot_sequence_json);
    if (!ids.length || typeof room.created_by !== 'string') continue;
    const roomId = String(room.id);
    const chainRoom = roomId === 'room_seed_chain';
    const flowId = chainRoom ? 'flow_seed_chain' : `flow_migrated_${roomId}`;
    const name = chainRoom ? 'Chain' : `${String(room.name)} flow`;
    const graph = chainRoom
      ? JSON.stringify(CHAIN_FLOW_GRAPH)
      : JSON.stringify({
          nodes: ids.map((id) => ({ id, kind: 'bot' as const })),
          edges: ids.slice(0, -1).map((from, index) => ({ from, to: ids[index + 1]! })),
        });
    try {
      insert.run(flowId, name, graph, room.created_by, now, now);
      assign.run(flowId, roomId);
    } catch (err) {
      console.warn(`[chatao-server] skipped flow migration for room ${roomId}`, err);
    }
  }
  getDb().exec(`ALTER TABLE rooms DROP COLUMN bot_sequence_json`);
  forceMentionOnFlowRooms();
}

/** A room that stores a flow id replies mention-only. */
function forceMentionOnFlowRooms(): void {
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(rooms)`).all());
  if (!cols.some((col) => col.name === 'flow_id')) return;
  if (!cols.some((col) => col.name === 'auto_act_policy')) return;
  getDb()
    .prepare(
      `UPDATE rooms
       SET auto_act_policy = 'mention'
       WHERE flow_id IS NOT NULL
         AND auto_act_policy != 'mention'`,
    )
    .run();
}

/**
 * Every flow is a graph. Older databases selected flow code with an
 * `impl` column ('chain' | 'collect' | 'graph') and stored an empty
 * graph for Chain and Collect. Convert those rows to their seeded
 * graphs, then rebuild the table without `impl`.
 */
function migrateFlowImplToGraph(): void {
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(flows)`).all());
  if (!cols.some((col) => col.name === 'impl')) return;

  const db = getDb();
  db.prepare(`UPDATE flows SET graph_json = ? WHERE impl = 'chain'`).run(
    JSON.stringify(CHAIN_FLOW_GRAPH),
  );
  db.prepare(`UPDATE flows SET graph_json = ? WHERE impl = 'collect'`).run(
    JSON.stringify(COLLECT_FLOW_GRAPH),
  );

  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN');
    db.exec(`
      CREATE TABLE flows_graph_rebuild (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        graph_json TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO flows_graph_rebuild (id, name, graph_json, created_by, created_at, updated_at)
      SELECT id, name, graph_json, created_by, created_at, updated_at FROM flows;
      DROP TABLE flows;
      ALTER TABLE flows_graph_rebuild RENAME TO flows;
    `);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Transaction already closed.
    }
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

/**
 * Older seeded Collect graphs, kept only to recognize an unedited seeded
 * Collect flow for `migrateSeededCollectGraph`:
 * - legacy: Dispatcher was its own join aggregator (Dispatcher ⇄ Survey / Reviewer).
 * - previous: Reviewer carried `join: 'all'` (before the system Joiner).
 */
const LEGACY_COLLECT_FLOW_GRAPH: FlowGraph = {
  nodes: [
    { id: 'bot_seed_dispatcher', kind: 'bot', join: 'all' },
    { id: 'bot_seed_survey', kind: 'bot' },
    { id: 'bot_seed_reviewer', kind: 'bot' },
  ],
  edges: [
    { from: 'bot_seed_dispatcher', to: 'bot_seed_survey' },
    { from: 'bot_seed_dispatcher', to: 'bot_seed_reviewer' },
    { from: 'bot_seed_survey', to: 'bot_seed_dispatcher' },
    { from: 'bot_seed_reviewer', to: 'bot_seed_dispatcher' },
  ],
};

const PREVIOUS_COLLECT_FLOW_GRAPH: FlowGraph = {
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

/** Node/edge set equality, ignoring order (layout positions ignored). */
function sameFlowGraph(a: FlowGraph, b: FlowGraph): boolean {
  const nodeKey = (node: FlowGraph['nodes'][number]) =>
    `${node.id}\0${node.kind}\0${node.join ?? ''}\0${node.systemOp ?? ''}\0${node.maxRounds ?? ''}\0${JSON.stringify(
      (node.rules ?? []).map((rule) => [
        typeof rule?.label === 'string' ? rule.label.trim().toLowerCase() : rule?.label,
        typeof rule?.expression === 'string'
          ? rule.expression.trim()
          : rule?.expression,
      ]),
    )}`;
  const edgeKey = (edge: FlowGraph['edges'][number]) =>
    `${edge.from}\0${edge.to}\0${edge.condition ?? ''}`;
  const sameSet = (left: string[], right: string[]) =>
    left.length === right.length &&
    left.every((key) => new Set(right).has(key));
  return (
    sameSet(a.nodes.map(nodeKey), b.nodes.map(nodeKey)) &&
    sameSet(a.edges.map(edgeKey), b.edges.map(edgeKey))
  );
}

/**
 * Convert a seeded flow in place — same flow id, same room assignment —
 * but only when it still exactly matches an older seeded graph. A flow
 * George edited in the Flows page is left untouched.
 */
function migrateSeededFlowGraph(
  flowId: string,
  oldGraphs: FlowGraph[],
  newGraph: FlowGraph,
  logLine: string,
): void {
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(flows)`).all());
  if (!cols.some((col) => col.name === 'graph_json')) return;
  const row = getDb()
    .prepare(`SELECT graph_json FROM flows WHERE id = ?`)
    .get(flowId) as { graph_json?: unknown } | undefined;
  if (!row || typeof row.graph_json !== 'string') return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.graph_json) as unknown;
  } catch {
    return;
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !Array.isArray((parsed as FlowGraph).nodes) ||
    !Array.isArray((parsed as FlowGraph).edges)
  ) {
    return;
  }
  if (!oldGraphs.some((old) => sameFlowGraph(parsed as FlowGraph, old))) {
    return;
  }
  // Layout positions are not part of the seeded shape; keep any the
  // user saved on the canvas for nodes that survive the conversion.
  const positions = new Map<string, { x: number; y: number }>(
    (parsed as FlowGraph).nodes.flatMap((node) =>
      node.position ? [[node.id, node.position] as const] : [],
    ),
  );
  const migrated: FlowGraph = {
    ...newGraph,
    nodes: newGraph.nodes.map((node) => {
      const position = positions.get(node.id);
      return position ? { ...node, position } : node;
    }),
  };
  getDb()
    .prepare(`UPDATE flows SET graph_json = ?, updated_at = ? WHERE id = ?`)
    .run(JSON.stringify(migrated), new Date().toISOString(), flowId);
  console.log(logLine);
}

/**
 * Collect is a one-phase graph with a system Joiner (human → Dispatcher →
 * Survey / Researcher → Joiner → Reviewer → human). Local seed creates the
 * seeded flow only if missing, and hosted deploys run with seed off, so
 * an existing seeded Collect flow may still hold an older seeded graph.
 */
function migrateSeededCollectGraph(): void {
  migrateSeededFlowGraph(
    COLLECT_FLOW_ID,
    [LEGACY_COLLECT_FLOW_GRAPH, PREVIOUS_COLLECT_FLOW_GRAPH],
    COLLECT_FLOW_GRAPH,
    '[chatao-server] migrated seeded Collect flow to Dispatcher/Survey/Researcher/Joiner/Reviewer graph',
  );
}

/**
 * Previous seeded Check graph (before the Decisioner): Checker branched
 * on its `ROUTE:` line with `maxRounds: 3` on Checker. Kept only to
 * recognize an unedited seeded Check flow for `migrateSeededCheckGraph`.
 */
const PREVIOUS_CHECK_FLOW_GRAPH: FlowGraph = {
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

/**
 * Intermediate seeded Check graph: Decisioner branching on Checker's
 * score fields. Kept only to recognize an unedited seeded Check flow
 * for `migrateSeededCheckGraph` (it may have been synced and the server
 * restarted before the PASS/FAIL verdict simplification).
 */
const SCORE_CHECK_FLOW_GRAPH: FlowGraph = {
  nodes: [
    { id: 'human', kind: 'human' },
    { id: 'bot_seed_worker', kind: 'bot' },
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

/**
 * Check is human → Worker → Checker → Decisioner (pass/revise/else on
 * Checker's PASS/FAIL verdict json, `maxRounds: 3` on the Decisioner).
 * An unedited seeded Check flow still holding either older seeded
 * graph — ROUTE-branching Checker, or score-rules Decisioner — converts
 * in place; an edited or non-seeded flow is left untouched.
 */
function migrateSeededCheckGraph(): void {
  migrateSeededFlowGraph(
    CHECK_FLOW_ID,
    [PREVIOUS_CHECK_FLOW_GRAPH, SCORE_CHECK_FLOW_GRAPH],
    CHECK_FLOW_GRAPH,
    '[chatao-server] migrated seeded Check flow to Worker/Checker/Decisioner graph',
  );
}

/** Ordered bot ids from the retired room column. */
function legacyBotSequence(raw: unknown): string[] {
  if (raw == null || raw === '') return [];
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function migrateUserRoleColumn(): void {
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(users)`).all());
  if (cols.some((c) => c.name === 'role')) return;
  getDb().exec(
    `ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'`,
  );
}

function migrateRoomVisibilityColumn(): void {
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(rooms)`).all());
  if (cols.some((c) => c.name === 'visibility')) return;
  getDb().exec(
    `ALTER TABLE rooms ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public'`,
  );
}

/**
 * Room reply override (`always` | `mention` | `decide`).
 * Continuity is a hard rule, not a room column — drop that leftover.
 * Rewrite stored `open` / `mention_only` / `bots_decide` / `default` onto the
 * public values. `open` is `decide`. `always` stays `always` and is not
 * rewritten to `decide` or from `open`. Those old strings are not accepted
 * on the API.
 */
function migrateRoomAutoActPolicy(): void {
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(rooms)`).all());
  const names = new Set(cols.map((c) => c.name));
  if (names.has('auto_act_continuity')) {
    getDb().exec(`ALTER TABLE rooms DROP COLUMN auto_act_continuity`);
  }
  if (!names.has('auto_act_policy')) {
    getDb().exec(
      `ALTER TABLE rooms ADD COLUMN auto_act_policy TEXT NOT NULL DEFAULT 'decide'`,
    );
  }
  getDb()
    .prepare(
      `UPDATE rooms
       SET auto_act_policy = CASE lower(trim(auto_act_policy))
         WHEN 'open' THEN 'decide'
         WHEN 'always' THEN 'always'
         WHEN 'mention' THEN 'mention'
         WHEN 'mention_only' THEN 'mention'
         WHEN 'mention-only' THEN 'mention'
         WHEN 'strict' THEN 'mention'
         WHEN 'decide' THEN 'decide'
         WHEN 'default' THEN 'decide'
         WHEN 'bots_decide' THEN 'decide'
         WHEN 'bots-decide' THEN 'decide'
         WHEN 'respect_bot' THEN 'decide'
         ELSE 'decide'
       END
       WHERE auto_act_policy IS NULL
          OR auto_act_policy NOT IN ('always', 'mention', 'decide')`,
    )
    .run();
}

/** Per-room auto-export (`auto_export`, default off). Existing rows keep their stored value. */
function migrateRoomAutoExportColumn(): void {
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(rooms)`).all());
  if (cols.some((c) => c.name === 'auto_export')) return;
  getDb().exec(
    `ALTER TABLE rooms ADD COLUMN auto_export INTEGER NOT NULL DEFAULT 0`,
  );
}

function migrateBotAutoActColumn(): void {
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(bots)`).all());
  if (cols.some((c) => c.name === 'auto_act')) return;
  getDb().exec(
    `ALTER TABLE bots ADD COLUMN auto_act TEXT NOT NULL DEFAULT 'mention'`,
  );
}

/** Retired silent-listener mode and bot-level `decide` → mention. */
function migrateRetiredBotAutoActNever(): void {
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(bots)`).all());
  if (!cols.some((c) => c.name === 'auto_act')) return;
  getDb()
    .prepare(
      `UPDATE bots SET auto_act = 'mention'
       WHERE lower(auto_act) IN ('never', 'off', 'none', 'decide')`,
    )
    .run();
}

function migrateActiveInterlocutorsTable(): void {
  getDb().exec(`
CREATE TABLE IF NOT EXISTS room_active_interlocutors (
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_room_active_interlocutors_bot
  ON room_active_interlocutors(bot_id);
`);
}


/**
 * Bot role removed (2026-12-18): name + capabilities in the roster are
 * sufficient; role was a redundant slug duplicating the name. Drop the
 * column from existing databases. Idempotent; fresh schema has no role.
 * ALTER TABLE DROP COLUMN is supported by the bundled SQLite; no table
 * rebuild needed and foreign keys referencing bots(id) are unaffected.
 */
function migrateDropBotRoleColumn(): void {
  if (!tableExists('bots')) return;
  const cols = rows<{ name: string }>(
    getDb().prepare(`PRAGMA table_info(bots)`).all(),
  );
  if (!cols.some((col) => col.name === 'role')) return;
  const db = getDb();
  db.exec('BEGIN');
  try {
    db.exec(`ALTER TABLE bots DROP COLUMN role`);
    const violations = rows<Record<string, unknown>>(
      db.prepare(`PRAGMA foreign_key_check`).all(),
    );
    if (violations.length) {
      throw new Error(
        `foreign_key_check failed after dropping bots.role: ${JSON.stringify(violations)}`,
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  console.log('[chatao-server] dropped bots.role column');
}
