import { getDb } from './index.js';
import { rows } from './sql.js';
import { rewriteDutyToRoster } from './roster-duties.js';

/**
 * Startup migrations a current database still needs.
 * Safe to call on every startup.
 */
export function migrateSchema(): void {
  migrateRosterDuties();
}

/**
 * Current stored duties still name other bots. Rewrite exact current
 * sentences to roster-and-capabilities wording. Watcher keeps the
 * structured @Reader mention. Idempotent after the new sentences land.
 */
function migrateRosterDuties(): void {
  if (!tableExists('bots')) return;
  const cols = rows<{ name: string }>(
    getDb().prepare(`PRAGMA table_info(bots)`).all(),
  );
  if (!cols.some((col) => col.name === 'description')) return;
  const found = rows<{ id: string; description: string | null }>(
    getDb()
      .prepare(`SELECT id, description FROM bots WHERE description IS NOT NULL`)
      .all(),
  );
  const update = getDb().prepare(
    `UPDATE bots SET description = ? WHERE id = ?`,
  );
  let changed = 0;
  for (const row of found) {
    if (typeof row.description !== 'string') continue;
    const next = rewriteDutyToRoster(row.description);
    if (next === row.description) continue;
    update.run(next, row.id);
    changed += 1;
  }
  if (changed) {
    console.log(
      `[chatao-server] roster-based duties applied to ${changed} bot dut${changed === 1 ? 'y' : 'ies'}`,
    );
  }
}

function tableExists(name: string): boolean {
  const row = getDb()
    .prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(name) as { ok: number } | undefined;
  return Boolean(row);
}
