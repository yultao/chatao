/**
 * First boot: if the users table is empty, create the admin from
 * CHATAO_ADMIN_USERNAME and CHATAO_ADMIN_PASSWORD. Both are required
 * in that case — there is no default admin account. Later boots with
 * existing users leave them alone and need neither variable.
 * Register stays role user. The password is never logged.
 */
import { getDb } from './db/index.js';
import { createUser } from './repos/users.js';

function userCount(): number {
  return (getDb().prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n;
}

export function ensureBootstrapAdmin(): void {
  if (userCount() > 0) return;

  const username = process.env.CHATAO_ADMIN_USERNAME?.trim();
  const password = process.env.CHATAO_ADMIN_PASSWORD;
  if (!username || !password) {
    throw new Error(
      'no users yet (new database, created automatically -- you do not ' +
        'need to create it): CHATAO_ADMIN_USERNAME and ' +
        'CHATAO_ADMIN_PASSWORD are required to create the first admin ' +
        'account. Set them in the environment (launch script / docker ' +
        'compose / .env). There is no default admin account.',
    );
  }
  if (username.length < 2 || password.length < 4) {
    throw new Error(
      'creating the first admin account: CHATAO_ADMIN_USERNAME needs min 2 chars and CHATAO_ADMIN_PASSWORD needs min 4 chars',
    );
  }

  createUser({
    username,
    password,
    // Login name stays as configured (admin); display name is Admin.
    displayName: username.toLowerCase() === 'admin' ? 'Admin' : username,
    role: 'admin',
  });
  console.log(`[chatao-server] created admin user ${username}`);
}
