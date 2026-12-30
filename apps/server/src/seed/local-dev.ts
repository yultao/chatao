/**
 * Optional local-dev seed. CHATAO_SEED must be set explicitly: "0"
 * skips seeding, "1" inserts whatever is in seed/data/ (empty in this
 * tree). Insert-only: existing rows stay DB-owned.
 */
import { createHash } from 'node:crypto';
import { getDb } from '../db/index.js';
import { getBotById, getBotTokenById } from '../repos/bots.js';
import { ensureFlow } from '../repos/flows.js';
import { addRoomMember, getRoomById, getRoomMember } from '../repos/rooms.js';
import { getUserById, getUserByUsername, type UserRole } from '../repos/users.js';
import { hashPassword } from '../util/passwords.js';
import { nowIso } from '../util/ids.js';
import { SEED_DATA } from './defaults.js';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function shouldRunLocalDevSeed(): boolean {
  const raw = process.env.CHATAO_SEED?.trim();
  if (raw === '1') return true;
  if (raw === '0') return false;
  throw new Error(
    `CHATAO_SEED must be set explicitly to "0" or "1", got ${JSON.stringify(raw ?? '(unset)')}. ` +
      'Set it in the environment (launch script / docker compose / .env). There is no default.',
  );
}

function ensureUser(spec: {
  id: string;
  username: string;
  displayName: string;
  password: string;
  role: UserRole;
}): void {
  const existing = getUserById(spec.id) ?? getUserByUsername(spec.username);
  if (existing) return;
  getDb()
    .prepare(
      `INSERT INTO users (id, username, display_name, password_hash, avatar_url, role, created_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)`,
    )
    .run(
      spec.id,
      spec.username,
      spec.displayName,
      hashPassword(spec.password),
      spec.role,
      nowIso(),
    );
}

function ensureBot(spec: {
  id: string;
  tokenId: string;
  token: string;
  name: string;
  description: string;
  capabilities: readonly string[];
  autoAct: 'always' | 'mention';
  createdBy: string;
}): void {
  const tokenHash = hashToken(spec.token);
  const tokenPrefix = spec.token.slice(0, 12);
  const now = nowIso();
  const db = getDb();
  const capabilitiesJson = JSON.stringify([...spec.capabilities]);

  const existing = getBotById(spec.id);
  if (!existing) {
    db.prepare(
      `INSERT INTO bots (
         id, name, token_hash, token_prefix, avatar_url, description,
         capabilities_json, auto_act, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
    ).run(
      spec.id,
      spec.name,
      tokenHash,
      tokenPrefix,
      spec.description,
      capabilitiesJson,
      spec.autoAct,
      spec.createdBy,
      now,
      now,
    );
  } else {
    db.prepare(
      `UPDATE bots SET token_hash = ?, token_prefix = ? WHERE id = ?`,
    ).run(tokenHash, tokenPrefix, spec.id);
  }

  const tokenRow = getBotTokenById(spec.tokenId);
  if (!tokenRow) {
    db.prepare(`DELETE FROM bot_tokens WHERE token_hash = ?`).run(tokenHash);
    db.prepare(
      `INSERT INTO bot_tokens (
         id, bot_id, token_hash, token_prefix, label, created_at, revoked_at
       ) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    ).run(spec.tokenId, spec.id, tokenHash, tokenPrefix, 'local-dev', now);
  } else if (tokenRow.revoked_at || tokenRow.token_hash !== tokenHash) {
    db.prepare(
      `UPDATE bot_tokens
       SET token_hash = ?, token_prefix = ?, label = ?, revoked_at = NULL
       WHERE id = ?`,
    ).run(tokenHash, tokenPrefix, 'local-dev', spec.tokenId);
  }
}

function ensurePublicRoom(
  room: {
    id: string;
    name: string;
    visibility: 'public' | 'private';
    autoActPolicy: 'always' | 'mention' | 'decide';
    flowId?: string;
  },
  createdBy: string,
): void {
  if (getRoomById(room.id)) return;
  const autoActPolicy = room.flowId ? 'mention' : room.autoActPolicy;
  getDb()
    .prepare(
      `INSERT INTO rooms (
         id, name, visibility, auto_act_policy, flow_id, created_by, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(room.id, room.name, room.visibility, autoActPolicy, room.flowId ?? null, createdBy, nowIso());
}

function ensureMember(
  roomId: string,
  actorId: string,
  actorKind: 'user' | 'bot',
  displayName?: string,
): void {
  if (getRoomMember(roomId, actorId)) return;
  addRoomMember(
    displayName === undefined
      ? { roomId, actorId, actorKind }
      : { roomId, actorId, actorKind, displayName },
  );
}

/** Seed local-dev rows when CHATAO_SEED=1. Public default skips. */
export function seedLocalDev(): void {
  if (!shouldRunLocalDevSeed()) {
    console.log('[chatao-server] local-dev seed skipped (CHATAO_SEED=0)');
    return;
  }

  if (
    SEED_DATA.users.length === 0 &&
    SEED_DATA.rooms.length === 0 &&
    SEED_DATA.bots.length === 0 &&
    SEED_DATA.flows.length === 0
  ) {
    console.log('[chatao-server] local-dev seed on, catalog empty — nothing to insert');
    return;
  }

  const ownerSpec = SEED_DATA.users.find((u) => u.role === 'admin') ?? SEED_DATA.users[0];
  if (!ownerSpec && (SEED_DATA.rooms.length > 0 || SEED_DATA.bots.length > 0 || SEED_DATA.flows.length > 0)) {
    throw new Error('local-dev seed: rooms/bots/flows need at least one users/*.json owner');
  }
  for (const user of SEED_DATA.users) ensureUser(user);

  if (!ownerSpec) {
    console.log('[chatao-server] local-dev seed ready: users only');
    return;
  }

  const owner = getUserById(ownerSpec.id) ?? getUserByUsername(ownerSpec.username);
  if (!owner) {
    throw new Error('local-dev seed: owner user missing after ensure');
  }

  for (const flow of SEED_DATA.flows) {
    ensureFlow({ id: flow.id, name: flow.name, graph: flow.graph, createdBy: owner.id });
  }

  const rooms = SEED_DATA.rooms;
  const bots = SEED_DATA.bots;

  for (const room of rooms) {
    ensurePublicRoom(room, owner.id);
  }

  for (const bot of bots) {
    ensureBot({ ...bot, createdBy: owner.id });
  }

  for (const room of rooms) {
    ensureMember(room.id, owner.id, 'user', owner.display_name);
  }

  for (const room of rooms) {
    for (const botId of room.members) {
      ensureMember(room.id, botId, 'bot');
    }
  }

  console.log(
    `[chatao-server] local-dev seed ready: users ${SEED_DATA.users.map((u) => u.username).join(',') || '(none)'}, ` +
      `rooms ${rooms.map((r) => r.name).join(', ') || '(none)'}, ` +
      `bots ${bots.length}, flows ${SEED_DATA.flows.length}`,
  );
}
