/**
 * First boot creates admin from env, or local default admin / 1234
 * when those vars are unset. Later boots leave existing users alone.
 * Later register stays role user. Password is not required in
 * assertions beyond login.
 * Run: npm run test:bootstrap-admin -w @chatao/server
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-bootstrap-admin-'));
process.env.CHATAO_SEED = '0';

const { initDb, closeDb, getDb } = await import('../src/db/index.ts');
const { seedLocalDev } = await import('../src/seed/local-dev.ts');
const { ensureBootstrapAdmin } = await import('../src/bootstrap-admin.ts');
const { authenticateUser, createUser, getUserByUsername } = await import('../src/repos/users.ts');

function userCount(): number {
  return (getDb().prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n;
}

function openFreshDb(name: string): void {
  closeDb();
  process.env.CHATAO_DB = path.join(dir, name);
  initDb(process.env.CHATAO_DB);
  seedLocalDev();
  assert.equal(userCount(), 0);
}

delete process.env.CHATAO_ADMIN_USERNAME;
delete process.env.CHATAO_ADMIN_PASSWORD;
openFreshDb('default.sqlite');
ensureBootstrapAdmin();
const localAdmin = getUserByUsername('admin');
assert.ok(localAdmin);
assert.equal(localAdmin.role, 'admin');
assert.ok(authenticateUser('admin', '1234'));
assert.equal(localAdmin.display_name, 'Admin');
ensureBootstrapAdmin();
assert.equal(userCount(), 1);

// Existing default admin with lowercase display name is capitalized;
// a hand-renamed display name is not touched.
getDb().prepare(`UPDATE users SET display_name = 'admin' WHERE username = 'admin'`).run();
ensureBootstrapAdmin();
assert.equal(getUserByUsername('admin')?.display_name, 'Admin');
getDb().prepare(`UPDATE users SET display_name = 'George' WHERE username = 'admin'`).run();
ensureBootstrapAdmin();
assert.equal(getUserByUsername('admin')?.display_name, 'George');
getDb().prepare(`UPDATE users SET display_name = 'Admin' WHERE username = 'admin'`).run();

const later = createUser({ username: 'pat', password: 'pass1234' });
assert.equal(later.role, 'user');
ensureBootstrapAdmin();
assert.equal(userCount(), 2);
assert.equal(getUserByUsername('admin')?.id, localAdmin.id);

process.env.CHATAO_ADMIN_USERNAME = 'owner';
process.env.CHATAO_ADMIN_PASSWORD = 'owner-pass';
openFreshDb('explicit.sqlite');
ensureBootstrapAdmin();
const owner = getUserByUsername('owner');
assert.ok(owner);
assert.equal(owner.role, 'admin');
assert.ok(authenticateUser('owner', 'owner-pass'));
ensureBootstrapAdmin();
assert.equal(userCount(), 1);

delete process.env.CHATAO_ADMIN_USERNAME;
delete process.env.CHATAO_ADMIN_PASSWORD;
createUser({ username: 'legacy', password: 'legacy-pass', role: 'admin' });
ensureBootstrapAdmin();
assert.equal(userCount(), 2);
assert.equal(getUserByUsername('legacy')?.role, 'admin');
assert.equal(getUserByUsername('admin'), undefined);

closeDb();
console.log('bootstrap admin ok');
