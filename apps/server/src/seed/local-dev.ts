/**
 * Idempotent local-dev seed: users, public rooms, TaoBots + tokens.
 * Disabled with CHATAO_SEED=0 (Render sets this). See seed/defaults.ts.
 */
import { createHash } from 'node:crypto';
import { getDb } from '../db/index.js';
import { deleteBot, getBotById, getBotTokenById, listBots } from '../repos/bots.js';
import { ensureFlow } from '../repos/flows.js';
import {
  addRoomMember,
  deleteRoom,
  getRoomById,
  listRooms,
} from '../repos/rooms.js';
import {
  getUserById,
  getUserByUsername,
  updateUserRole,
  type UserRole,
} from '../repos/users.js';
import { hashPassword } from '../util/passwords.js';
import { nowIso } from '../util/ids.js';
import {
  RETIRED_LEGACY_USERNAMES,
  RETIRED_SEED_BOT_IDS,
  RETIRED_SEED_ROOM_IDS,
  SEED_BOTS,
  SEED_CHAIN_FLOW,
  SEED_CHECK_FLOW,
  SEED_COLLECT_FLOW,
  SEED_PUBLIC_ROOMS,
  SEED_USERS,
} from './defaults.js';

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
  const existing = getUserById(spec.id) ?? getUserByUsername(spec.username);
  if (!existing) {
    const createdAt = nowIso();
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
        createdAt,
      );
    return;
  }
  // Keep seed credentials + role in sync on re-boot (local-dev only).
  getDb()
    .prepare(
      `UPDATE users
       SET username = ?, display_name = ?, password_hash = ?, role = ?
       WHERE id = ?`,
    )
    .run(
      spec.username,
      spec.displayName,
      hashPassword(spec.password),
      spec.role,
      existing.id,
    );
  if (existing.id !== spec.id) {
    // Username collided with a non-seed id — role already updated on that row.
    updateUserRole(existing.id, spec.role);
  }
}

/**
 * Ensure a local-dev bot row + token exist for connect.
 * Inserts the server-owned profile (name, role, duty, capabilities, reply
 * policy). On re-seed, refreshes the token and fills a blank profile, and
 * does not overwrite a duty someone already saved in the UI.
 *
 * Minutes Reader is the exception. A saved duty is replaced when it does
 * not mention a folder, or when it still mentions `bot_seed_chinese` and does
 * not mention `bot_seed_minutes_translator`. A duty that already names
 * `bot_seed_minutes_translator` stays, including a hand edit. Name, role,
 * capabilities, and reply policy on that row stay either way. Other bots'
 * saved duties stay. Chinese's Glass duty is not overwritten.
 */
function ensureBot(spec: {
  id: string;
  tokenId: string;
  token: string;
  name: string;
  role: string;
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
         id, name, token_hash, token_prefix, avatar_url, role, description,
         capabilities_json, auto_act, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      spec.id,
      spec.name,
      tokenHash,
      tokenPrefix,
      spec.role,
      spec.description,
      capabilitiesJson,
      spec.autoAct,
      spec.createdBy,
      now,
      now,
    );
  } else {
    const blank = !existing.role?.trim() && !existing.description?.trim();
    const readerDuty = existing.description ?? '';
    const readerNamesNewTranslator = readerDuty.includes('bot_seed_minutes_translator');
    const replaceReaderDuty =
      spec.id === SEED_BOTS.meetingReader.id &&
      !readerNamesNewTranslator &&
      (!/folder/i.test(readerDuty) || readerDuty.includes('bot_seed_chinese'));
    if (blank) {
      db.prepare(
        `UPDATE bots
         SET name = ?,
             token_hash = ?,
             token_prefix = ?,
             role = ?,
             description = ?,
             capabilities_json = ?,
             auto_act = ?,
             created_by = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(
        spec.name,
        tokenHash,
        tokenPrefix,
        spec.role,
        spec.description,
        capabilitiesJson,
        spec.autoAct,
        spec.createdBy,
        now,
        spec.id,
      );
    } else if (replaceReaderDuty) {
      // Duty only. A hand-edited Reader duty that already names Translator stays.
      db.prepare(
        `UPDATE bots
         SET description = ?,
             token_hash = ?,
             token_prefix = ?,
             created_by = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(spec.description, tokenHash, tokenPrefix, spec.createdBy, now, spec.id);
    } else {
      // Keep a saved profile. Refresh connect credentials only.
      db.prepare(
        `UPDATE bots
         SET token_hash = ?, token_prefix = ?, created_by = ?, updated_at = ?
         WHERE id = ?`,
      ).run(tokenHash, tokenPrefix, spec.createdBy, now, spec.id);
    }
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
    /** When set, re-seed assigns this flow. Omitted leaves any saved assignment. */
    flowId?: string;
  },
  createdBy: string,
): void {
  const existing = getRoomById(room.id);
  // A stored flow (seeded or kept) is mention-only. No flow keeps the catalog policy.
  const resultingFlowId = room.flowId ?? existing?.flowId ?? null;
  const autoActPolicy = resultingFlowId ? 'mention' : room.autoActPolicy;
  if (!existing) {
    getDb()
      .prepare(
        `INSERT INTO rooms (
           id, name, visibility, auto_act_policy, flow_id, created_by, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        room.id,
        room.name,
        room.visibility,
        autoActPolicy,
        room.flowId ?? null,
        createdBy,
        nowIso(),
      );
  } else if (room.flowId) {
    getDb()
      .prepare(
        `UPDATE rooms
         SET name = ?,
             visibility = ?,
             auto_act_policy = ?,
             flow_id = ?,
             created_by = ?
         WHERE id = ?`,
      )
      .run(room.name, room.visibility, autoActPolicy, room.flowId, createdBy, room.id);
  } else {
    // Rooms without a seeded flow keep a flow the user assigned.
    getDb()
      .prepare(
        `UPDATE rooms
         SET name = ?,
             visibility = ?,
             auto_act_policy = ?,
             created_by = ?
         WHERE id = ?`,
      )
      .run(room.name, room.visibility, autoActPolicy, createdBy, room.id);
  }
}

function ensureMember(
  roomId: string,
  actorId: string,
  actorKind: 'user' | 'bot',
  displayName?: string,
): void {
  addRoomMember(
    displayName === undefined
      ? { roomId, actorId, actorKind }
      : { roomId, actorId, actorKind, displayName },
  );
}

/**
 * Drop prior seed rooms/bots when upgrading an existing local DB.
 * Memberships go even when the bot row is already gone: `room_members`
 * does not reference `bots`, so an earlier delete can leave the id on a room.
 */
function retireLegacySeedCatalog(): void {
  const db = getDb();
  for (const botId of RETIRED_SEED_BOT_IDS) {
    db.prepare(
      `DELETE FROM room_members WHERE actor_id = ? AND actor_kind = 'bot'`,
    ).run(botId);
    if (getBotById(botId)) {
      deleteBot(botId);
    }
  }
  for (const roomId of RETIRED_SEED_ROOM_IDS) {
    if (getRoomById(roomId)) {
      deleteRoom(roomId);
    }
  }
}

/**
 * Remove leftover non-seed users (at least `yultao`) and anything they own.
 * Protected seed rooms/bot stubs are reassigned to admin if somehow still owned
 * by the retired user — never deleted.
 */
function retireLegacyUsers(adminId: string): void {
  const protectRoomIds = new Set<string>(Object.values(SEED_PUBLIC_ROOMS).map((r) => r.id));
  const protectBotIds = new Set<string>(Object.values(SEED_BOTS).map((b) => b.id));
  const protectUserIds = new Set<string>([
    ...Object.values(SEED_USERS).map((u) => u.id),
    adminId,
  ]);
  const protectUsernames = new Set(
    Object.values(SEED_USERS).map((u) => u.username.toLowerCase()),
  );
  const db = getDb();

  for (const username of RETIRED_LEGACY_USERNAMES) {
    const user = getUserByUsername(username);
    if (!user) continue;
    if (protectUserIds.has(user.id)) continue;
    if (protectUsernames.has(user.username.toLowerCase())) continue;

    // Keep seeded public rooms + bot stubs; re-home to admin if needed.
    for (const botId of protectBotIds) {
      const bot = getBotById(botId);
      if (bot?.created_by === user.id) {
        db.prepare(`UPDATE bots SET created_by = ?, updated_at = ? WHERE id = ?`).run(
          adminId,
          nowIso(),
          botId,
        );
      }
    }
    for (const roomId of protectRoomIds) {
      const room = getRoomById(roomId);
      if (room?.created_by === user.id) {
        db.prepare(`UPDATE rooms SET created_by = ? WHERE id = ?`).run(adminId, roomId);
      }
    }

    for (const bot of listBots()) {
      if (bot.created_by === user.id && !protectBotIds.has(bot.id)) {
        deleteBot(bot.id);
      }
    }
    for (const room of listRooms()) {
      if (room.created_by === user.id && !protectRoomIds.has(room.id)) {
        deleteRoom(room.id);
      }
    }

    db.prepare(
      `DELETE FROM room_members WHERE actor_id = ? AND actor_kind = 'user'`,
    ).run(user.id);
    // sessions + room_active_interlocutors cascade from users
    db.prepare(`DELETE FROM users WHERE id = ?`).run(user.id);
    console.log(
      `[chatao-server] local-dev seed retired legacy user ${user.username} (${user.id})`,
    );
  }
}

/** Retire old seed catalog + leftover non-seed users. */
function retireLegacy(adminId: string): void {
  retireLegacySeedCatalog();
  retireLegacyUsers(adminId);
}

/** Seed local-dev users, public rooms, and TaoBots when enabled. */
export function seedLocalDev(): void {
  if (!shouldRunLocalDevSeed()) {
    console.log('[chatao-server] local-dev seed skipped (CHATAO_SEED=0)');
    return;
  }

  ensureUser(SEED_USERS.admin);
  ensureUser(SEED_USERS.guest);

  const admin = getUserById(SEED_USERS.admin.id) ?? getUserByUsername(SEED_USERS.admin.username);
  if (!admin) {
    throw new Error('local-dev seed: admin user missing after ensure');
  }
  const guest = getUserById(SEED_USERS.guest.id) ?? getUserByUsername(SEED_USERS.guest.username);
  if (!guest) {
    throw new Error('local-dev seed: guest user missing after ensure');
  }

  retireLegacy(admin.id);

  ensureFlow({
    id: SEED_CHAIN_FLOW.id,
    name: SEED_CHAIN_FLOW.name,
    graph: SEED_CHAIN_FLOW.graph,
    createdBy: admin.id,
  });
  ensureFlow({
    id: SEED_COLLECT_FLOW.id,
    name: SEED_COLLECT_FLOW.name,
    graph: SEED_COLLECT_FLOW.graph,
    createdBy: admin.id,
  });
  ensureFlow({
    id: SEED_CHECK_FLOW.id,
    name: SEED_CHECK_FLOW.name,
    graph: SEED_CHECK_FLOW.graph,
    createdBy: admin.id,
  });

  const rooms = Object.values(SEED_PUBLIC_ROOMS);
  const bots = Object.values(SEED_BOTS);

  for (const room of rooms) {
    ensurePublicRoom(room, admin.id);
  }

  for (const bot of bots) {
    ensureBot({ ...bot, createdBy: admin.id });
  }

  for (const room of rooms) {
    ensureMember(room.id, admin.id, 'user', admin.display_name);
  }

  for (const bot of bots) {
    for (const roomKey of bot.rooms) {
      const room = SEED_PUBLIC_ROOMS[roomKey];
      // No display name here — preserves prior register updates on re-seed.
      ensureMember(room.id, bot.id, 'bot');
    }
  }

  // Chinese stays in Glass. Drop a Minutes membership left from an older seed.
  getDb()
    .prepare(
      `DELETE FROM room_members
       WHERE room_id = ? AND actor_id = ? AND actor_kind = 'bot'`,
    )
    .run(SEED_PUBLIC_ROOMS.minutes.id, SEED_BOTS.chinese.id);

  console.log(
    `[chatao-server] local-dev seed ready: users admin+guest (pw ${SEED_USERS.admin.password}), ` +
      `rooms ${rooms.map((r) => `${r.name}=${r.id}`).join(', ')}, ` +
      `bots ${bots.map((b) => b.id).join(', ')} (role/duty/capabilities/reply policy on the server), ` +
      `flows ${SEED_CHAIN_FLOW.name}=${SEED_CHAIN_FLOW.id} on Chain, ` +
      `${SEED_COLLECT_FLOW.name}=${SEED_COLLECT_FLOW.id} on Collect, ` +
      `${SEED_CHECK_FLOW.name}=${SEED_CHECK_FLOW.id} on Check — tokens in README (not for production)`,
  );
}
