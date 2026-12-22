/**
 * Public seed catalog is empty. Optional CHATAO_SEED=1 inserts nothing.
 * Run: npm run test:seed-data -w @chatao/server
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadSeedData } from '../src/seed/load-seed-data.js';

const data = loadSeedData();
assert.equal(data.users.length, 0);
assert.equal(data.rooms.length, 0);
assert.equal(data.bots.length, 0);
assert.equal(data.flows.length, 0);

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-seed-boot-'));
process.env.CHATAO_DB = path.join(dir, 't.sqlite');
process.env.CHATAO_SEED = '0';

const { initDb, closeDb, getDb } = await import('../src/db/index.ts');
const { migrateSchema } = await import('../src/db/migrate.ts');
const { seedLocalDev } = await import('../src/seed/local-dev.ts');

initDb();
migrateSchema();
seedLocalDev();
assert.equal((getDb().prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n, 0);
assert.equal((getDb().prepare(`SELECT COUNT(*) AS n FROM rooms`).get() as { n: number }).n, 0);
assert.equal((getDb().prepare(`SELECT COUNT(*) AS n FROM bots`).get() as { n: number }).n, 0);
assert.equal((getDb().prepare(`SELECT COUNT(*) AS n FROM flows`).get() as { n: number }).n, 0);

process.env.CHATAO_SEED = '1';
seedLocalDev();
assert.equal((getDb().prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n, 0);
assert.equal((getDb().prepare(`SELECT COUNT(*) AS n FROM rooms`).get() as { n: number }).n, 0);
assert.equal(
  getDb().prepare(`SELECT 1 AS ok FROM users WHERE username IN ('admin', 'guest') LIMIT 1`).get(),
  undefined,
);

closeDb();
console.log('seed data ok');
