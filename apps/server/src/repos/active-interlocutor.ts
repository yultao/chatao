/**
 * Per-(room, human user) active bot for continuity.
 *
 * After a human @mentions a bot (or replies to one), that human may send
 * **one** plain follow-up in the same room without @. Then the row is cleared
 * and they must @ again. Someone else speaking in the room also clears it.
 *
 * Peer bots never use this store — they wake only on structured mentions[].
 * Server is authoritative; advertised on `message.new.autoActContext.activeBotId`
 * and `room.joined.activeBot` for the joining human.
 */
import { getDb } from '../db/index.js';
import { row, rows } from '../db/sql.js';
import { nowIso } from '../util/ids.js';

export interface ActiveInterlocutorRow {
  room_id: string;
  user_id: string;
  bot_id: string;
  updated_at: string;
}

export function getActiveInterlocutor(
  roomId: string,
  userId: string,
): ActiveInterlocutorRow | undefined {
  return row<ActiveInterlocutorRow>(
    getDb()
      .prepare(
        `SELECT * FROM room_active_interlocutors WHERE room_id = ? AND user_id = ?`,
      )
      .get(roomId, userId),
  );
}

export function listActiveInterlocutorsForRoom(
  roomId: string,
): ActiveInterlocutorRow[] {
  return rows<ActiveInterlocutorRow>(
    getDb()
      .prepare(`SELECT * FROM room_active_interlocutors WHERE room_id = ?`)
      .all(roomId),
  );
}

export function setActiveInterlocutor(
  roomId: string,
  userId: string,
  botId: string,
): void {
  const now = nowIso();
  getDb()
    .prepare(
      `INSERT INTO room_active_interlocutors (room_id, user_id, bot_id, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(room_id, user_id) DO UPDATE SET
         bot_id = excluded.bot_id,
         updated_at = excluded.updated_at`,
    )
    .run(roomId, userId, botId, now);
}

export function clearActiveInterlocutor(roomId: string, userId: string): void {
  getDb()
    .prepare(
      `DELETE FROM room_active_interlocutors WHERE room_id = ? AND user_id = ?`,
    )
    .run(roomId, userId);
}
