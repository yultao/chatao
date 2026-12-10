import { getDb } from '../db/index.js';
import { row, rows } from '../db/sql.js';
import { nowIso } from '../util/ids.js';

/** Durable per-bot-per-room session (product surface; not WS sessionId). */
export interface BotSessionRow {
  bot_id: string;
  room_id: string;
  thread_id: string | null;
  runtime_session_id: string | null;
  last_seen_message_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface BotSessionPublic {
  botId: string;
  roomId: string;
  threadId?: string;
  runtimeSessionId?: string;
  lastSeenMessageId?: string;
  createdAt: string;
  updatedAt: string;
}

export function botSessionToPublic(row: BotSessionRow): BotSessionPublic {
  const out: BotSessionPublic = {
    botId: row.bot_id,
    roomId: row.room_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (row.thread_id) out.threadId = row.thread_id;
  if (row.runtime_session_id) out.runtimeSessionId = row.runtime_session_id;
  if (row.last_seen_message_id) out.lastSeenMessageId = row.last_seen_message_id;
  return out;
}

export function getBotSession(botId: string, roomId: string): BotSessionRow | undefined {
  return row<BotSessionRow>(
    getDb()
      .prepare(`SELECT * FROM bot_sessions WHERE bot_id = ? AND room_id = ?`)
      .get(botId, roomId),
  );
}

export function listBotSessions(botId: string): BotSessionRow[] {
  return rows<BotSessionRow>(
    getDb()
      .prepare(`SELECT * FROM bot_sessions WHERE bot_id = ? ORDER BY updated_at DESC`)
      .all(botId),
  );
}

export function upsertBotSession(input: {
  botId: string;
  roomId: string;
  threadId?: string | null;
  runtimeSessionId?: string | null;
  lastSeenMessageId?: string | null;
}): BotSessionRow {
  const existing = getBotSession(input.botId, input.roomId);
  const now = nowIso();

  if (!existing) {
    getDb()
      .prepare(
        `INSERT INTO bot_sessions (
           bot_id, room_id, thread_id, runtime_session_id, last_seen_message_id,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.botId,
        input.roomId,
        input.threadId ?? null,
        input.runtimeSessionId ?? null,
        input.lastSeenMessageId ?? null,
        now,
        now,
      );
    return getBotSession(input.botId, input.roomId)!;
  }

  // Partial update: undefined leaves prior value; null clears.
  const threadId =
    input.threadId === undefined ? existing.thread_id : input.threadId;
  const runtimeSessionId =
    input.runtimeSessionId === undefined
      ? existing.runtime_session_id
      : input.runtimeSessionId;
  const lastSeenMessageId =
    input.lastSeenMessageId === undefined
      ? existing.last_seen_message_id
      : input.lastSeenMessageId;

  getDb()
    .prepare(
      `UPDATE bot_sessions
       SET thread_id = ?,
           runtime_session_id = ?,
           last_seen_message_id = ?,
           updated_at = ?
       WHERE bot_id = ? AND room_id = ?`,
    )
    .run(
      threadId,
      runtimeSessionId,
      lastSeenMessageId,
      now,
      input.botId,
      input.roomId,
    );

  return getBotSession(input.botId, input.roomId)!;
}
