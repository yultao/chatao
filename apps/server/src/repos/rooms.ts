import type { ActorKind, ActorRef, RoomAutoActPolicy } from '@chatao/protocol';
import { parseRoomAutoActPolicy, parseStoredRoomBotSequence } from '@chatao/protocol';
import { getDb } from '../db/index.js';
import { row, rows } from '../db/sql.js';
import { newId, nowIso } from '../util/ids.js';
import { getBotById, botToActor } from './bots.js';
import {
  getUserById,
  normalizeUserRole,
  userToActor,
  type UserRole,
  type UserRow,
} from './users.js';

/** Room access mode: public (anyone may join) or private (owner + members + admin). */
export type RoomVisibility = 'public' | 'private';

export interface RoomRow {
  id: string;
  name: string;
  visibility: RoomVisibility;
  /** Room reply override: always | mention | decide. */
  autoActPolicy: RoomAutoActPolicy;
  /**
   * Ordered bot ids. Empty means this room has no sequence and model
   * mentions stand. Chain is seeded; other rooms start empty.
   */
  botSequence: string[];
  created_by: string;
  created_at: string;
}

export interface RoomMemberRow {
  room_id: string;
  actor_id: string;
  actor_kind: 'user' | 'bot';
  display_name: string | null;
  joined_at: string;
}

function normalizeVisibility(raw: unknown): RoomVisibility {
  return raw === 'private' ? 'private' : 'public';
}

function mapRoom(raw: Record<string, unknown> | undefined): RoomRow | undefined {
  if (!raw) return undefined;
  return {
    id: String(raw.id),
    name: String(raw.name),
    visibility: normalizeVisibility(raw.visibility),
    autoActPolicy: parseRoomAutoActPolicy(
      typeof raw.auto_act_policy === 'string' ? raw.auto_act_policy : undefined,
    ),
    botSequence: parseStoredRoomBotSequence(raw.bot_sequence_json),
    created_by: String(raw.created_by),
    created_at: String(raw.created_at),
  };
}

export function createRoom(input: {
  name: string;
  createdBy: string;
  visibility?: RoomVisibility;
  /** Default `decide`: do not override each bot's own always/mention. */
  autoActPolicy?: RoomAutoActPolicy;
}): RoomRow {
  const id = newId('room');
  const createdAt = nowIso();
  const visibility = input.visibility ?? 'public';
  const autoActPolicy = input.autoActPolicy ?? 'decide';
  const db = getDb();

  db.prepare(
    `INSERT INTO rooms (id, name, visibility, auto_act_policy, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, input.name.trim(), visibility, autoActPolicy, input.createdBy, createdAt);

  const user = getUserById(input.createdBy);
  db.prepare(
    `INSERT INTO room_members (room_id, actor_id, actor_kind, display_name, joined_at)
     VALUES (?, ?, 'user', ?, ?)`,
  ).run(id, input.createdBy, user?.display_name ?? null, createdAt);

  return getRoomById(id)!;
}

export function getRoomById(id: string): RoomRow | undefined {
  return mapRoom(
    getDb().prepare(`SELECT * FROM rooms WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined,
  );
}

export function listRooms(): RoomRow[] {
  return rows<Record<string, unknown>>(
    getDb().prepare(`SELECT * FROM rooms ORDER BY created_at DESC`).all(),
  )
    .map((r) => mapRoom(r)!)
    .filter(Boolean);
}

/** True when the user created the room (sole owner today). */
export function userOwnsRoom(room: RoomRow, userId: string): boolean {
  return room.created_by === userId;
}

export function isAdminUser(user: Pick<UserRow, 'role'> | UserRole): boolean {
  const role = typeof user === 'string' ? user : user.role;
  return normalizeUserRole(role) === 'admin';
}

/**
 * Clear message history: room owner or app admin (same gate as other privileged
 * room actions, with admin included so ops can wipe history without ownership).
 */
export function canClearRoomHistory(
  room: RoomRow,
  user: Pick<UserRow, 'id' | 'role'>,
): boolean {
  return userOwnsRoom(room, user.id) || isAdminUser(user);
}

/**
 * List visibility:
 * - admin: every room
 * - user: public rooms + rooms they created (own private)
 */
export function canSeeRoom(
  room: RoomRow,
  user: Pick<UserRow, 'id' | 'role'>,
): boolean {
  if (isAdminUser(user)) return true;
  if (normalizeVisibility(room.visibility) === 'public') return true;
  return userOwnsRoom(room, user.id);
}

/** Rooms visible in the sidebar for this user. */
export function listRoomsVisibleToUser(user: Pick<UserRow, 'id' | 'role'>): RoomRow[] {
  return listRooms().filter((room) => canSeeRoom(room, user));
}

/**
 * Join / open ACL.
 * Public: anyone authenticated may join.
 * Private: members, room owner, or admin (admin may open others' private rooms).
 * Bots: membership required for private (no admin role).
 */
export function canJoinRoom(room: RoomRow, actorId: string): boolean {
  const user = getUserById(actorId);
  if (user && isAdminUser(user)) return true;
  if (normalizeVisibility(room.visibility) === 'public') return true;
  if (userOwnsRoom(room, actorId)) return true;
  return isRoomMember(room.id, actorId);
}

export function renameRoom(roomId: string, name: string): RoomRow | undefined {
  return updateRoom(roomId, { name });
}

/**
 * Update room name and/or visibility. Creator-only at the HTTP layer.
 * Omitting a field leaves it unchanged. Empty name is rejected.
 */
export function updateRoom(
  roomId: string,
  input: {
    name?: string;
    visibility?: RoomVisibility;
    autoActPolicy?: RoomAutoActPolicy;
    /** Replace the ordered bot list. Empty clears the sequence. */
    botSequence?: string[];
  },
): RoomRow | undefined {
  const existing = getRoomById(roomId);
  if (!existing) return undefined;

  let name = existing.name;
  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (!trimmed) return undefined;
    name = trimmed;
  }

  const visibility =
    input.visibility !== undefined
      ? normalizeVisibility(input.visibility)
      : existing.visibility;

  const autoActPolicy = input.autoActPolicy ?? existing.autoActPolicy;
  const botSequence = input.botSequence ?? existing.botSequence;
  const sequenceJson = botSequence.length ? JSON.stringify(botSequence) : null;

  getDb()
    .prepare(
      `UPDATE rooms
       SET name = ?,
           visibility = ?,
           auto_act_policy = ?,
           bot_sequence_json = ?
       WHERE id = ?`,
    )
    .run(name, visibility, autoActPolicy, sequenceJson, roomId);

  return getRoomById(roomId)!;
}

export type BotSequenceInput =
  | { ok: true; ids: string[] }
  | { ok: false; message: string };

/**
 * Client-supplied sequence. Every id must be a bot currently in the room.
 * Empty is valid and means no sequence. Duplicates are rejected.
 */
export function parseBotSequenceInput(roomId: string, raw: unknown): BotSequenceInput {
  if (!Array.isArray(raw)) {
    return { ok: false, message: 'botSequence must be an array of bot ids' };
  }
  const memberIds = new Set(
    listRoomMembers(roomId)
      .filter((member) => member.actor_kind === 'bot')
      .map((member) => member.actor_id),
  );
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) {
      return { ok: false, message: 'botSequence entries must be bot ids' };
    }
    const id = item.trim();
    if (seen.has(id)) {
      return { ok: false, message: 'botSequence cannot repeat a bot' };
    }
    if (!memberIds.has(id)) {
      return { ok: false, message: 'botSequence can only include bots in this room' };
    }
    seen.add(id);
    ids.push(id);
  }
  return { ok: true, ids };
}

/**
 * Delete a room. FK cascades remove members, messages (+mentions), and bot_sessions.
 * Callers should clear live WS room subscriptions separately.
 */
export function deleteRoom(roomId: string): boolean {
  const result = getDb().prepare(`DELETE FROM rooms WHERE id = ?`).run(roomId);
  return Number(result.changes ?? 0) > 0;
}

export function addRoomMember(input: {
  roomId: string;
  actorId: string;
  actorKind: 'user' | 'bot';
  displayName?: string;
}): RoomMemberRow {
  const joinedAt = nowIso();
  getDb()
    .prepare(
      `INSERT INTO room_members (room_id, actor_id, actor_kind, display_name, joined_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(room_id, actor_id) DO UPDATE SET
         display_name = COALESCE(excluded.display_name, room_members.display_name)`,
    )
    .run(
      input.roomId,
      input.actorId,
      input.actorKind,
      input.displayName ?? null,
      joinedAt,
    );
  return getRoomMember(input.roomId, input.actorId)!;
}

export function removeRoomMember(roomId: string, actorId: string): void {
  getDb()
    .prepare(`DELETE FROM room_members WHERE room_id = ? AND actor_id = ?`)
    .run(roomId, actorId);
}

export function getRoomMember(roomId: string, actorId: string): RoomMemberRow | undefined {
  return row<RoomMemberRow>(
    getDb()
      .prepare(`SELECT * FROM room_members WHERE room_id = ? AND actor_id = ?`)
      .get(roomId, actorId),
  );
}

export function listRoomMembers(roomId: string): RoomMemberRow[] {
  return rows<RoomMemberRow>(
    getDb()
      .prepare(`SELECT * FROM room_members WHERE room_id = ? ORDER BY joined_at ASC`)
      .all(roomId),
  );
}

export function isRoomMember(roomId: string, actorId: string): boolean {
  return Boolean(getRoomMember(roomId, actorId));
}

/** Durable room memberships for an actor (user or bot), ordered by join time. */
export function listRoomsForActor(actorId: string): Array<RoomRow & { joined_at: string }> {
  return rows<Record<string, unknown>>(
    getDb()
      .prepare(
        `SELECT r.id, r.name, r.visibility, r.auto_act_policy, r.bot_sequence_json,
                r.created_by, r.created_at, rm.joined_at
         FROM rooms r
         INNER JOIN room_members rm ON rm.room_id = r.id
         WHERE rm.actor_id = ?
         ORDER BY rm.joined_at ASC`,
      )
      .all(actorId),
  ).map((r) => ({
    ...mapRoom(r)!,
    joined_at: String(r.joined_at),
  }));
}

export function resolveActorRef(actorId: string, actorKind: ActorKind): ActorRef {
  if (actorKind === 'bot') {
    const bot = getBotById(actorId);
    if (bot) return botToActor(bot);
  }
  if (actorKind === 'user') {
    const user = getUserById(actorId);
    if (user) return userToActor(user);
  }
  return { id: actorId, kind: actorKind };
}

export function membersToActors(roomId: string): ActorRef[] {
  return listRoomMembers(roomId).map((m) => {
    const resolved = resolveActorRef(m.actor_id, m.actor_kind);
    if (m.display_name && !resolved.displayName) {
      return { ...resolved, displayName: m.display_name };
    }
    return resolved;
  });
}
