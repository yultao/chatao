/**
 * First boot: if the users table is empty, create the admin from
 * CHATAO_ADMIN_USERNAME and CHATAO_ADMIN_PASSWORD. Unset values use
 * the local default username admin (display name Admin) and password
 * 1234. Later boots
 * leave existing users alone. If that username already exists, do
 * not recreate it. Register stays role user. The password is never
 * logged.
 */
import { getDb } from './db/index.js';
import { createUser, getUserByUsername } from './repos/users.js';

const DEFAULT_ADMIN_USERNAME = 'admin';
const DEFAULT_ADMIN_DISPLAY_NAME = 'Admin';
const DEFAULT_ADMIN_PASSWORD = '1234';

function userCount(): number {
  return (getDb().prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n;
}

export function ensureBootstrapAdmin(): void {
  const username = process.env.CHATAO_ADMIN_USERNAME?.trim() || DEFAULT_ADMIN_USERNAME;
  const password = process.env.CHATAO_ADMIN_PASSWORD || DEFAULT_ADMIN_PASSWORD;

  const existing = getUserByUsername(username);
  if (existing) {
    // Default admin created before the display name was capitalized:
    // exact seeded value only, a hand-renamed display name is left alone.
    if (
      username === DEFAULT_ADMIN_USERNAME &&
      existing.display_name === DEFAULT_ADMIN_USERNAME
    ) {
      getDb()
        .prepare(`UPDATE users SET display_name = ? WHERE id = ?`)
        .run(DEFAULT_ADMIN_DISPLAY_NAME, existing.id);
    }
    return;
  }
  if (userCount() > 0) return;

  if (username.length < 2 || password.length < 4) {
    throw new Error(
      'empty user table: CHATAO_ADMIN_USERNAME needs min 2 chars and CHATAO_ADMIN_PASSWORD needs min 4 chars',
    );
  }

  createUser({
    username,
    password,
    displayName: username === DEFAULT_ADMIN_USERNAME ? DEFAULT_ADMIN_DISPLAY_NAME : username,
    role: 'admin',
  });
  console.log(`[chatao-server] created admin user ${username}`);
}
