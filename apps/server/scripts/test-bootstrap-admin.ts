/**
 * First boot creates the admin only from explicit
 * CHATAO_ADMIN_USERNAME / CHATAO_ADMIN_PASSWORD. Empty DB without
 * them is a startup error — there is no default admin account.
 * Later boots leave existing users alone and need neither variable.
 * Later register stays role user.
 * Run: npm run test:bootstrap-admin -w @chatao/server
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-bootstrap-admin-'));
process.env.CHATAO_SEED = '0';
// Explicit test configuration: server code has no defaults.
process.env.CHATAO_DB = path.join(dir, 'initial.sqlite');
process.env.HOST = '127.0.0.1';
process.env.PORT = '0';
process.env.CHATAO_EXPORT_DIR = path.join(dir, 'exports');
process.env.CHATAO_ATTACHMENTS_DIR = path.join(dir, 'attachments');
process.env.CHATAO_CORS_ORIGINS = '*';
process.env.COOKIE_SECURE = '0';
process.env.COOKIE_SAMESITE = 'lax';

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

// Empty DB, no admin env: fail fast naming both variables, create nobody.
delete process.env.CHATAO_ADMIN_USERNAME;
delete process.env.CHATAO_ADMIN_PASSWORD;
openFreshDb('no-admin.sqlite');
assert.throws(() => ensureBootstrapAdmin(), /CHATAO_ADMIN_USERNAME/);
assert.throws(() => ensureBootstrapAdmin(), /CHATAO_ADMIN_PASSWORD/);
assert.equal(userCount(), 0);

// Only one of the two set: still fail fast.
process.env.CHATAO_ADMIN_USERNAME = 'owner';
assert.throws(() => ensureBootstrapAdmin(), /CHATAO_ADMIN_PASSWORD/);
assert.equal(userCount(), 0);

// Both set: admin created exactly as configured.
process.env.CHATAO_ADMIN_PASSWORD = 'owner-pass';
ensureBootstrapAdmin();
const owner = getUserByUsername('owner');
assert.ok(owner);
assert.equal(owner.role, 'admin');
assert.equal(owner.display_name, 'owner');
assert.ok(authenticateUser('owner', 'owner-pass'));
ensureBootstrapAdmin();
assert.equal(userCount(), 1);

const later = createUser({ username: 'pat', password: 'pass1234' });
assert.equal(later.role, 'user');
ensureBootstrapAdmin();
assert.equal(userCount(), 2);

// Existing users: admin env no longer needed, nobody new is created.
delete process.env.CHATAO_ADMIN_USERNAME;
delete process.env.CHATAO_ADMIN_PASSWORD;
ensureBootstrapAdmin();
assert.equal(userCount(), 2);
assert.equal(getUserByUsername('admin'), undefined);

// Fresh DB, username admin: login name stays admin, display name is
// Admin from creation — no later UPDATE fixing it up.
openFreshDb('admin.sqlite');
process.env.CHATAO_ADMIN_USERNAME = 'admin';
process.env.CHATAO_ADMIN_PASSWORD = 'admin-pass';
ensureBootstrapAdmin();
const admin = getUserByUsername('admin');
assert.ok(admin);
assert.equal(admin.username, 'admin');
assert.equal(admin.display_name, 'Admin');
assert.equal(admin.role, 'admin');

// Existing users are left alone: a lowercase display name already in
// the DB is not rewritten by bootstrap.
openFreshDb('existing.sqlite');
createUser({ username: 'admin', password: 'admin-pass', displayName: 'admin', role: 'admin' });
ensureBootstrapAdmin();
assert.equal(getUserByUsername('admin')?.display_name, 'admin');
delete process.env.CHATAO_ADMIN_USERNAME;
delete process.env.CHATAO_ADMIN_PASSWORD;

closeDb();
console.log('bootstrap admin ok');
