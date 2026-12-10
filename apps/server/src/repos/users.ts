import type { ActorRef } from '@chatao/protocol';
import { getDb } from '../db/index.js';
import { row } from '../db/sql.js';
import { newId, newToken, nowIso } from '../util/ids.js';
import { hashPassword, verifyPassword } from '../util/passwords.js';
import { config } from '../config.js';

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  avatar_url: string | null;
  created_at: string;
}

export function createUser(input: {
  username: string;
  password: string;
  displayName?: string;
}): UserRow {
  const id = newId('user');
  const createdAt = nowIso();
  const displayName = input.displayName?.trim() || input.username;
  const passwordHash = hashPassword(input.password);

  getDb()
    .prepare(
      `INSERT INTO users (id, username, display_name, password_hash, avatar_url, created_at)
       VALUES (?, ?, ?, ?, NULL, ?)`,
    )
    .run(id, input.username.trim(), displayName, passwordHash, createdAt);

  return getUserById(id)!;
}

export function getUserById(id: string): UserRow | undefined {
  return row<UserRow>(getDb().prepare(`SELECT * FROM users WHERE id = ?`).get(id));
}

export function getUserByUsername(username: string): UserRow | undefined {
  return row<UserRow>(
    getDb().prepare(`SELECT * FROM users WHERE username = ? COLLATE NOCASE`).get(username.trim()),
  );
}

export function authenticateUser(username: string, password: string): UserRow | undefined {
  const user = getUserByUsername(username);
  if (!user) return undefined;
  if (!verifyPassword(password, user.password_hash)) return undefined;
  return user;
}

export function userToActor(user: UserRow): ActorRef {
  const actor: ActorRef = {
    id: user.id,
    kind: 'user',
    displayName: user.display_name,
  };
  if (user.avatar_url) actor.avatarUrl = user.avatar_url;
  return actor;
}

export interface SessionRow {
  token: string;
  user_id: string;
  expires_at: string;
  created_at: string;
}

export function createSession(userId: string): SessionRow {
  const token = newToken(32);
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + config.sessionTtlMs).toISOString();
  getDb()
    .prepare(
      `INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
    )
    .run(token, userId, expiresAt, createdAt);
  return { token, user_id: userId, expires_at: expiresAt, created_at: createdAt };
}

export function getSession(token: string): SessionRow | undefined {
  const session = row<SessionRow>(
    getDb().prepare(`SELECT * FROM sessions WHERE token = ?`).get(token),
  );
  if (!session) return undefined;
  if (new Date(session.expires_at).getTime() < Date.now()) {
    deleteSession(token);
    return undefined;
  }
  return session;
}

export function deleteSession(token: string): void {
  getDb().prepare(`DELETE FROM sessions WHERE token = ?`).run(token);
}

export function getUserForSession(token: string): UserRow | undefined {
  const session = getSession(token);
  if (!session) return undefined;
  return getUserById(session.user_id);
}
