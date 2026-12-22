/**
 * First boot: if the users table is empty, create the admin from
 * CHATAO_ADMIN_USERNAME and CHATAO_ADMIN_PASSWORD. Later boots leave
 * existing users alone. Register stays role user. The password is
 * never logged.
 */
import { getDb } from './db/index.js';
import { createUser, getUserByUsername } from './repos/users.js';

function userCount(): number {
  return (getDb().prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n;
}

export function ensureBootstrapAdmin(): void {
  if (userCount() > 0) return;

  const username = process.env.CHATAO_ADMIN_USERNAME?.trim() ?? '';
  const password = process.env.CHATAO_ADMIN_PASSWORD ?? '';
  if (username.length < 2 || password.length < 4) {
    throw new Error(
      'empty user table: set CHATAO_ADMIN_USERNAME (min 2 chars) and CHATAO_ADMIN_PASSWORD (min 4 chars) before first start',
    );
  }
  if (getUserByUsername(username)) return;

  createUser({
    username,
    password,
    displayName: username,
    role: 'admin',
  });
  console.log(`[chatao-server] created admin user ${username} from CHATAO_ADMIN_USERNAME`);
}
