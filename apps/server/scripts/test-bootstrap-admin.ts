/**
 * First boot creates admin from env; later register stays role user.
 * Password is not required in assertions beyond login.
 * Run: npm run test:bootstrap-admin -w @chatao/server
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-bootstrap-admin-'));
process.env.CHATAO_DB = path.join(dir, 't.sqlite');
process.env.CHATAO_SEED = '0';
process.env.CHATAO_ADMIN_USERNAME = 'owner';
process.env.CHATAO_ADMIN_PASSWORD = 'owner-pass';

const { initDb, closeDb, getDb } = await import('../src/db/index.ts');
const { migrateSchema } = await import('../src/db/migrate.ts');
const { seedLocalDev } = await import('../src/seed/local-dev.ts');
const { ensureBootstrapAdmin } = await import('../src/bootstrap-admin.ts');
const { authenticateUser, createUser, getUserByUsername } = await import('../src/repos/users.ts');

initDb();
migrateSchema();
seedLocalDev();
assert.equal((getDb().prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n, 0);

ensureBootstrapAdmin();
const admin = getUserByUsername('owner');
assert.ok(admin);
assert.equal(admin.role, 'admin');
assert.ok(authenticateUser('owner', 'owner-pass'));

ensureBootstrapAdmin();
assert.equal((getDb().prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n, 1);

const later = createUser({ username: 'pat', password: 'pass1234' });
assert.equal(later.role, 'user');

closeDb();
console.log('bootstrap admin ok');
