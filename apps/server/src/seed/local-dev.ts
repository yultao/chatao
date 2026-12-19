/**
 * Local-dev seed: creates the initial users, public rooms, flows, TaoBots
 * + tokens, and memberships — insert-only. Once a row exists in the
 * database, the database owns it: re-seeding never renames, overwrites,
 * or deletes existing data. The one exception is bot token credentials,
 * refreshed so start-all bots keep authenticating with the seed tokens.
 * Disabled with CHATAO_SEED=0 (Render sets this). Data files: seed/data/
 * via load-seed-data.ts.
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
  const raw = process.env.CHATAO_SEED?.trim().toLowerCase();
  if (raw === '0' || raw === 'false' || raw === 'off' || raw === 'no') return false;
  if (raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes') return true;
  // Default on for clone→run; hosted deploys should set CHATAO_SEED=0.
  return true;
}

function ensureUser(spec: {
  id: string;
  username: string;
  displayName: string;
  password: string;
  role: UserRole;
}): void {
  // Insert-only: an existing user row (by id or username) is DB-owned —
  // seed never resets its password, display name, or role.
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

/**
 * Create a local-dev bot row + token if missing. An existing bot row is
 * DB-owned: name, duty, capabilities, and reply policy are never
 * overwritten (no fill-if-blank, no duty replacement). Only the token
 * credential is refreshed so start-all bots keep authenticating.
 */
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
    // Existing row is DB-owned. Refresh connect credentials only.
    db.prepare(
      `UPDATE bots SET token_hash = ?, token_prefix = ? WHERE id = ?`,
    ).run(tokenHash, tokenPrefix, spec.id);
  }

  const tokenRow = getBotTokenById(spec.tokenId);
  if (!tokenRow) {
    // Drop any prior active row with the same hash (unique), then insert seed token.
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
  // Insert-only: an existing room keeps its name, visibility, policy,
  // and flow assignment exactly as stored.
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
  // Insert-only: an existing membership (and its display_name) is kept.
  if (getRoomMember(roomId, actorId)) return;
  addRoomMember(
    displayName === undefined
      ? { roomId, actorId, actorKind }
      : { roomId, actorId, actorKind, displayName },
  );
}

/** Seed local-dev users, public rooms, and TaoBots when enabled. */
export function seedLocalDev(): void {
  if (!shouldRunLocalDevSeed()) {
    console.log('[chatao-server] local-dev seed skipped (CHATAO_SEED=0)');
    return;
  }

  const adminSpec = SEED_DATA.users.find((u) => u.key === 'admin');
  const guestSpec = SEED_DATA.users.find((u) => u.key === 'guest');
  if (!adminSpec || !guestSpec) {
    throw new Error('local-dev seed: users/*.json must define admin and guest');
  }
  for (const user of SEED_DATA.users) ensureUser(user);

  const admin = getUserById(adminSpec.id) ?? getUserByUsername(adminSpec.username);
  if (!admin) {
    throw new Error('local-dev seed: admin user missing after ensure');
  }
  const guest = getUserById(guestSpec.id) ?? getUserByUsername(guestSpec.username);
  if (!guest) {
    throw new Error('local-dev seed: guest user missing after ensure');
  }

  for (const flow of SEED_DATA.flows) {
    ensureFlow({ id: flow.id, name: flow.name, graph: flow.graph, createdBy: admin.id });
  }

  const rooms = SEED_DATA.rooms;
  const bots = SEED_DATA.bots;

  for (const room of rooms) {
    ensurePublicRoom(room, admin.id);
  }

  for (const bot of bots) {
    ensureBot({ ...bot, createdBy: admin.id });
  }

  for (const room of rooms) {
    ensureMember(room.id, admin.id, 'user', admin.display_name);
  }

  for (const room of rooms) {
    for (const botId of room.members) {
      // No display name here — preserves prior register updates on re-seed.
      ensureMember(room.id, botId, 'bot');
    }
  }

  console.log(
    `[chatao-server] local-dev seed ready: users admin+guest (pw ${adminSpec.password}), ` +
      `rooms ${rooms.map((r) => `${r.name}=${r.id}`).join(', ')}, ` +
      `bots ${bots.map((b) => b.id).join(', ')} (duty/capabilities/reply policy on the server), ` +
      `flows ${SEED_DATA.flows.map((f) => `${f.name}=${f.id}`).join(', ')} — tokens in README (not for production)`,
  );
}
