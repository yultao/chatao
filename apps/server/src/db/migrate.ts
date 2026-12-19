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
import { RETIRED_SEED_BOT_IDS } from '../seed/defaults.js';

/**
 * Additive SQLite migrations for columns introduced after the initial schema.
 * Safe to call on every startup.
 */
export function migrateSchema(): void {
  migrateSeedIdRenames();
  migrateGlassSilentDuty();
  migrateRoomVisibilityColumn();
  migrateRoomAutoActPolicy();
  migrateRoomFlows();
  migrateFlowImplToGraph();
  migrateSeededCollectGraph();
  migrateSeededCheckGraph();
  migrateBotAutoActColumn();
  migrateRetiredBotAutoActNever();
  migrateActiveInterlocutorsTable();
  migrateUserRoleColumn();
  migrateSeedRoomCatalog();
}

/**
 * Seed ids were renamed to match display names (2026-12-18): Glass/Devs/
 * Minutes/Specs rooms and Grammar/Concise/Enrich/Chinese/English/Tester/
 * Dispatcher/Reviewer/Interface designer bots. Existing databases rename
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
  ['bot_seed_interface', 'bot_seed_interface_designer'],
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
  ['tok_seed_interface', 'tok_seed_interface_designer'],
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
  const botRenames = SEED_BOT_ID_RENAMES.filter(([from, to]) => {
    if (!rowExists('bots', 'id', from)) return false;
    if (rowExists('bots', 'id', to)) {
      console.warn(
        `[chatao-server] seed id rename skipped: both ${from} and ${to} exist; leaving both untouched`,
      );
      return false;
    }
    return true;
  });
  const tokenRenames = SEED_TOKEN_ID_RENAMES.filter(([from, to]) => {
    if (!rowExists('bot_tokens', 'id', from)) return false;
    if (rowExists('bot_tokens', 'id', to)) {
      console.warn(
        `[chatao-server] seed token id rename skipped: both ${from} and ${to} exist; leaving both untouched`,
      );
      return false;
    }
    return true;
  });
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
    // Role slugs follow the id for the two Devs seats whose slug changed.
    if (tableExists('bots')) {
      db.prepare(
        `UPDATE bots SET role = 'tester' WHERE id = 'bot_seed_tester' AND role = 'quality'`,
      ).run();
      db.prepare(
        `UPDATE bots SET role = 'interface_designer' WHERE id = 'bot_seed_interface_designer' AND role = 'interface'`,
      ).run();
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
 * Glass bots no longer carry a [SILENT] instruction (2026-12-18): Teacher
 * and Enrich appended the token to real replies. Seed profiles dropped the
 * sentence, but saved duties are fill-if-blank, so strip the sentence from
 * the seven Glass bots' stored descriptions. Other rooms keep [SILENT].
 * Idempotent; only the exact seeded sentences are removed, the rest of the
 * duty text is preserved byte for byte.
 */
const GLASS_BOT_IDS = [
  'bot_seed_grammar',
  'bot_seed_concise',
  'bot_seed_enrich',
  'bot_seed_rephrase',
  'bot_seed_chinese',
  'bot_seed_english',
  'bot_seed_teacher',
] as const;

const GLASS_SILENT_SENTENCES = [
  // REPLY_FORMAT long form (Grammar/Concise/Enrich/Rephrase/Chinese/English).
  'If you have nothing useful to post after a wake, reply with exactly [SILENT] (runtime posts no chat message) — never post whitespace-only or instruction-about-empty-lines text.',
  // Teacher short form.
  'If you have nothing useful to post after a wake, reply with exactly [SILENT] (runtime posts no chat message).',
] as const;

function stripGlassSilentSentences(description: string): string {
  let next = description;
  for (const sentence of GLASS_SILENT_SENTENCES) {
    // Mid/end of duty: the sentence follows a space separator.
    next = next.split(` ${sentence}`).join('');
    // Start of duty: sentence plus its trailing separator space.
    if (next.startsWith(`${sentence} `)) {
      next = next.slice(sentence.length + 1);
    } else if (next === sentence) {
      next = '';
    }
  }
  return next;
}

function migrateGlassSilentDuty(): void {
  if (!tableExists('bots')) return;
  const cols = rows<{ name: string }>(
    getDb().prepare(`PRAGMA table_info(bots)`).all(),
  );
  if (!cols.some((col) => col.name === 'description')) return;
  const placeholders = GLASS_BOT_IDS.map(() => '?').join(', ');
  const found = rows<{ id: string; description: string | null }>(
    getDb()
      .prepare(
        `SELECT id, description FROM bots
         WHERE id IN (${placeholders}) AND description LIKE '%[SILENT]%'`,
      )
      .all(...GLASS_BOT_IDS),
  );
  const update = getDb().prepare(
    `UPDATE bots SET description = ? WHERE id = ?`,
  );
  let stripped = 0;
  for (const row of found) {
    if (typeof row.description !== 'string') continue;
    const next = stripGlassSilentSentences(row.description);
    if (next !== row.description) {
      update.run(next, row.id);
      stripped += 1;
    }
  }
  if (stripped) {
    console.log(
      `[chatao-server] removed [SILENT] instruction from ${stripped} Glass bot dut${stripped === 1 ? 'y' : 'ies'}`,
    );
  }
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
 * Seeded-room catalog changes that must apply on every boot, including
 * hosted deploys with CHATAO_SEED=0 (seed itself is local-dev only):
 * - Display names are forced to Glass / Devs / Minutes on the seeded
 *   room ids (id renames happen in `migrateSeedIdRenames`). Minutes stays
 *   mention-only. A flow the room already stores is left in place.
 * - Every id in `RETIRED_SEED_BOT_IDS` is removed from `room_members` even
 *   when the bot row is already gone (`room_members.actor_id` does not
 *   reference `bots`). The bot row is deleted when it is still there.
 *   Flow graphs drop those bot nodes and the edges that touch them.
 * - Hub (`room_seed_hub`) is deleted (FK cascades members/messages/mentions/
 *   sessions — Hub history is destroyed).
 * Idempotent: after the first boot the rows are gone / names already match.
 */
function migrateSeedRoomCatalog(): void {
  const db = getDb();
  const renames: Array<[string, string]> = [
    ['room_seed_glass', 'Glass'],
    ['room_seed_devs', 'Devs'],
    ['room_seed_minutes', 'Minutes'],
  ];
  for (const [roomId, name] of renames) {
    const row = db.prepare(`SELECT name FROM rooms WHERE id = ?`).get(roomId) as
      | { name: string }
      | undefined;
    if (row && row.name !== name) {
      db.prepare(`UPDATE rooms SET name = ? WHERE id = ?`).run(name, roomId);
      console.log(`[chatao-server] renamed seeded room ${roomId} '${row.name}' -> '${name}'`);
    }
  }
  const minutesPolicy = db
    .prepare(
      `UPDATE rooms SET auto_act_policy = 'mention'
       WHERE id = 'room_seed_minutes' AND auto_act_policy != 'mention'`,
    )
    .run();
  if (Number(minutesPolicy.changes ?? 0) > 0) {
    console.log('[chatao-server] Minutes room policy set to mention');
  }
  const retired = new Set<string>(RETIRED_SEED_BOT_IDS);
  let removedBots = 0;
  let removedMembers = 0;
  for (const botId of retired) {
    const members = db
      .prepare(`DELETE FROM room_members WHERE actor_id = ? AND actor_kind = 'bot'`)
      .run(botId);
    removedMembers += Number(members.changes ?? 0);
    const result = db.prepare(`DELETE FROM bots WHERE id = ?`).run(botId);
    removedBots += Number(result.changes ?? 0);
  }
  const scrubbedFlows = scrubRetiredBotsFromFlows(retired);
  const roomResult = db.prepare(`DELETE FROM rooms WHERE id = 'room_seed_hub'`).run();
  if (Number(roomResult.changes ?? 0) > 0 || removedBots > 0 || removedMembers > 0) {
    console.log(
      `[chatao-server] retired seed bots: ${removedBots} bot row(s), ${removedMembers} membership(s)` +
        (Number(roomResult.changes ?? 0) > 0 ? '; removed Hub room room_seed_hub' : ''),
    );
  }
  if (scrubbedFlows > 0) {
    console.log(
      `[chatao-server] removed retired bot ids from ${scrubbedFlows} flow graph(s)`,
    );
  }
}

/**
 * A stored flow can still name a bot boot has deleted. Drop those bot
 * nodes and any edge that touches them so the graph no longer cites a
 * retired id. Human and system nodes stay.
 */
function scrubRetiredBotsFromFlows(retired: ReadonlySet<string>): number {
  const db = getDb();
  const table = db
    .prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'flows'`)
    .get() as { ok: number } | undefined;
  if (!table) return 0;
  const flows = rows<{ id: string; graph_json: string }>(
    db.prepare(`SELECT id, graph_json FROM flows`).all(),
  );
  let changed = 0;
  for (const flow of flows) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(flow.graph_json) as unknown;
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object') continue;
    const graph = parsed as { nodes?: unknown; edges?: unknown };
    if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) continue;
    const removed = new Set<string>();
    const nodes = graph.nodes.filter((node) => {
      if (!node || typeof node !== 'object') return true;
      const row = node as { id?: unknown; kind?: unknown };
      if (row.kind === 'bot' && typeof row.id === 'string' && retired.has(row.id)) {
        removed.add(row.id);
        return false;
      }
      return true;
    });
    if (removed.size === 0) continue;
    const edges = graph.edges.filter((edge) => {
      if (!edge || typeof edge !== 'object') return true;
      const row = edge as { from?: unknown; to?: unknown };
      const fromRetired = typeof row.from === 'string' && removed.has(row.from);
      const toRetired = typeof row.to === 'string' && removed.has(row.to);
      return !fromRetired && !toRetired;
    });
    db.prepare(`UPDATE flows SET graph_json = ?, updated_at = ? WHERE id = ?`).run(
      JSON.stringify({ ...graph, nodes, edges }),
      new Date().toISOString(),
      flow.id,
    );
    changed += 1;
  }
  return changed;
}
