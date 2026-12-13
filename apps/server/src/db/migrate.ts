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
  ensureCollectFlowImpl();
  migrateBotAutoActColumn();
  migrateRetiredBotAutoActNever();
  migrateActiveInterlocutorsTable();
  migrateUserRoleColumn();
}

const EMPTY_GRAPH_JSON = '{"nodes":[],"edges":[]}';

/**
 * Reusable flows. A room stores `flow_id` only (NULL = no flow).
 * A leftover ordered `bot_sequence_json` becomes a graph flow, then the
 * column is dropped. Chain is the code flow `flow_seed_chain`, not that list.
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
  ensureFlowImplColumn();
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(rooms)`).all());
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('flow_id')) {
    getDb().exec(
      `ALTER TABLE rooms ADD COLUMN flow_id TEXT REFERENCES flows(id) ON DELETE SET NULL`,
    );
  }
  if (!names.has('bot_sequence_json')) {
    markChainFlow();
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
    `INSERT INTO flows (id, name, impl, graph_json, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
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
    const impl = chainRoom ? 'chain' : 'graph';
    const graph = chainRoom
      ? EMPTY_GRAPH_JSON
      : JSON.stringify({
          nodes: ids.map((id) => ({ id, kind: 'bot' as const })),
          edges: ids.slice(0, -1).map((from, index) => ({ from, to: ids[index + 1]! })),
        });
    try {
      insert.run(flowId, name, impl, graph, room.created_by, now, now);
      assign.run(flowId, roomId);
    } catch (err) {
      console.warn(`[chatao-server] skipped flow migration for room ${roomId}`, err);
    }
  }
  getDb().exec(`ALTER TABLE rooms DROP COLUMN bot_sequence_json`);
  markChainFlow();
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

function ensureFlowImplColumn(): void {
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(flows)`).all());
  if (!cols.length || cols.some((col) => col.name === 'impl')) return;
  getDb().exec(`ALTER TABLE flows ADD COLUMN impl TEXT NOT NULL DEFAULT 'graph'`);
}

/**
 * Older databases checked impl IN ('chain', 'graph'). Rebuild so 'collect' fits.
 * Tables created without that check are left alone.
 */
function ensureCollectFlowImpl(): void {
  const found = getDb()
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'flows'`)
    .get() as { sql?: string } | undefined;
  const sql = found?.sql ?? '';
  if (!sql || sql.includes("'collect'")) return;
  if (!/CHECK\s*\(\s*impl\s+IN/i.test(sql)) return;

  const db = getDb();
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN');
    db.exec(`
      CREATE TABLE flows_impl_rebuild (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        impl TEXT NOT NULL DEFAULT 'graph' CHECK (impl IN ('chain', 'graph', 'collect')),
        graph_json TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO flows_impl_rebuild (id, name, impl, graph_json, created_by, created_at, updated_at)
      SELECT id, name, impl, graph_json, created_by, created_at, updated_at FROM flows;
      DROP TABLE flows;
      ALTER TABLE flows_impl_rebuild RENAME TO flows;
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

/** Chain's rewrite is its code. A stored graph is not the handoff. */
function markChainFlow(): void {
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(flows)`).all());
  if (!cols.some((col) => col.name === 'impl')) return;
  getDb()
    .prepare(
      `UPDATE flows SET impl = 'chain', graph_json = ? WHERE id = 'flow_seed_chain'`,
    )
    .run(EMPTY_GRAPH_JSON);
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
