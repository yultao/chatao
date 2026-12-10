/**
 * Per-(room, human user) active bot interlocutor.
 *
 * Used for conversation continuity: after a human @mentions a bot (or a bot
 * replies to that human), follow-up messages from that human in the same room
 * may auto-act that bot without a fresh @mention.
 *
 * Server is authoritative; advertised on `message.new.autoActContext.activeBotId`.
 */
import { getDb } from '../db/index.js';
import { row } from '../db/sql.js';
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
