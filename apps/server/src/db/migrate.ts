import {
  CHAIN_FLOW_GRAPH,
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
  migrateRoomVisibilityColumn();
  migrateRoomAutoActPolicy();
  migrateRoomFlows();
  migrateFlowImplToGraph();
  migrateSeededCollectGraph();
  migrateBotAutoActColumn();
  migrateRetiredBotAutoActNever();
  migrateActiveInterlocutorsTable();
  migrateUserRoleColumn();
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
 * - legacy: Dispatch was its own join aggregator (Dispatch ⇄ Survey / Review).
 * - previous: Reviewer carried `join: 'all'` (before the system Joiner).
 */
const LEGACY_COLLECT_FLOW_GRAPH: FlowGraph = {
  nodes: [
    { id: 'bot_seed_dispatch', kind: 'bot', join: 'all' },
    { id: 'bot_seed_survey', kind: 'bot' },
    { id: 'bot_seed_review', kind: 'bot' },
  ],
  edges: [
    { from: 'bot_seed_dispatch', to: 'bot_seed_survey' },
    { from: 'bot_seed_dispatch', to: 'bot_seed_review' },
    { from: 'bot_seed_survey', to: 'bot_seed_dispatch' },
    { from: 'bot_seed_review', to: 'bot_seed_dispatch' },
  ],
};

const PREVIOUS_COLLECT_FLOW_GRAPH: FlowGraph = {
  nodes: [
    { id: 'human', kind: 'human' },
    { id: 'bot_seed_dispatch', kind: 'bot' },
    { id: 'bot_seed_survey', kind: 'bot' },
    { id: 'bot_seed_researcher', kind: 'bot' },
    { id: 'bot_seed_review', kind: 'bot', join: 'all' },
  ],
  edges: [
    { from: 'human', to: 'bot_seed_dispatch' },
    { from: 'bot_seed_dispatch', to: 'bot_seed_survey' },
    { from: 'bot_seed_dispatch', to: 'bot_seed_researcher' },
    { from: 'bot_seed_survey', to: 'bot_seed_review' },
    { from: 'bot_seed_researcher', to: 'bot_seed_review' },
    { from: 'bot_seed_review', to: 'human' },
  ],
};

/** Node/edge set equality, ignoring order (layout positions ignored). */
function sameFlowGraph(a: FlowGraph, b: FlowGraph): boolean {
  const nodeKey = (node: FlowGraph['nodes'][number]) =>
    `${node.id}\0${node.kind}\0${node.join ?? ''}\0${node.systemOp ?? ''}\0${node.maxRounds ?? ''}`;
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
 * Collect is a one-phase graph with a system Joiner (human → Dispatcher →
 * Survey / Researcher → Join → Reviewer → human). Local seed creates the
 * seeded flow only if missing, and hosted deploys run with seed off, so
 * an existing seeded Collect flow may still hold an older seeded graph.
 * Convert it in place — same flow id, same room assignment — but only
 * when it still exactly matches an older seeded graph. A flow George
 * edited in the Flows page is left untouched.
 */
function migrateSeededCollectGraph(): void {
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(flows)`).all());
  if (!cols.some((col) => col.name === 'graph_json')) return;
  const row = getDb()
    .prepare(`SELECT graph_json FROM flows WHERE id = ?`)
    .get(COLLECT_FLOW_ID) as { graph_json?: unknown } | undefined;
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
  if (
    !sameFlowGraph(parsed as FlowGraph, LEGACY_COLLECT_FLOW_GRAPH) &&
    !sameFlowGraph(parsed as FlowGraph, PREVIOUS_COLLECT_FLOW_GRAPH)
  ) {
    return;
  }
  getDb()
    .prepare(`UPDATE flows SET graph_json = ?, updated_at = ? WHERE id = ?`)
    .run(JSON.stringify(COLLECT_FLOW_GRAPH), new Date().toISOString(), COLLECT_FLOW_ID);
  console.log(
    '[chatao-server] migrated seeded Collect flow to Dispatcher/Survey/Researcher/Join/Reviewer graph',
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
 * three public values. Those old strings are not accepted on the API.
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
         WHEN 'open' THEN 'always'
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
