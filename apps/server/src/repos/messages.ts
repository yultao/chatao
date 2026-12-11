import type { ActorRef, MessageMention, RoomMessage } from '@chatao/protocol';
import { getDb } from '../db/index.js';
import { row, rows } from '../db/sql.js';
import { newId, nowIso } from '../util/ids.js';
import { resolveActorRef } from './rooms.js';

export interface MessageRow {
  id: string;
  room_id: string;
  sender_id: string;
  sender_kind: 'user' | 'bot' | 'system';
  sender_display_name: string | null;
  text: string;
  reply_to_message_id: string | null;
  correlation_id: string | null;
  client_message_id: string | null;
  created_at: string;
}

export interface MessageMentionRow {
  message_id: string;
  mention_id: string;
  mention_kind: 'bot' | 'user' | 'room';
  display_name: string | null;
  range_start: number | null;
  range_end: number | null;
}

export interface InsertMessageInput {
  roomId: string;
  sender: ActorRef;
  text: string;
  mentions?: MessageMention[];
  replyToMessageId?: string;
  correlationId?: string;
  clientMessageId?: string;
  /** Optional durable message id (defaults to new id). */
  messageId?: string;
}

export class IdempotencyConflictError extends Error {
  constructor(public readonly existing: RoomMessage) {
    super('idempotency_conflict');
    this.name = 'IdempotencyConflictError';
  }
}

function mentionRows(messageId: string): MessageMentionRow[] {
  return rows<MessageMentionRow>(
    getDb().prepare(`SELECT * FROM message_mentions WHERE message_id = ?`).all(messageId),
  );
}

function rowToMention(row: MessageMentionRow): MessageMention {
  const mention: MessageMention = {
    id: row.mention_id,
    kind: row.mention_kind,
  };
  if (row.display_name) mention.displayName = row.display_name;
  if (row.range_start != null && row.range_end != null) {
    mention.range = { start: row.range_start, end: row.range_end };
  }
  return mention;
}

export function messageRowToRoomMessage(row: MessageRow): RoomMessage {
  const sender = resolveActorRef(row.sender_id, row.sender_kind);
  if (row.sender_display_name) sender.displayName = row.sender_display_name;

  const mentions = mentionRows(row.id).map(rowToMention);
  const message: RoomMessage = {
    id: row.id,
    roomId: row.room_id,
    sender,
    text: row.text,
    createdAt: row.created_at,
  };
  if (mentions.length) message.mentions = mentions;
  if (row.reply_to_message_id) message.replyToMessageId = row.reply_to_message_id;
  if (row.correlation_id) message.correlationId = row.correlation_id;
  if (row.client_message_id) message.clientMessageId = row.client_message_id;
  return message;
}

export function getMessageById(id: string): RoomMessage | undefined {
  const found = row<MessageRow>(
    getDb().prepare(`SELECT * FROM messages WHERE id = ?`).get(id),
  );
  return found ? messageRowToRoomMessage(found) : undefined;
}

export function findByClientMessageId(
  roomId: string,
  clientMessageId: string,
): RoomMessage | undefined {
  const found = row<MessageRow>(
    getDb()
      .prepare(`SELECT * FROM messages WHERE room_id = ? AND client_message_id = ?`)
      .get(roomId, clientMessageId),
  );
  return found ? messageRowToRoomMessage(found) : undefined;
}

export function insertMessage(input: InsertMessageInput): RoomMessage {
  if (input.clientMessageId) {
    const existing = findByClientMessageId(input.roomId, input.clientMessageId);
    if (existing) {
      throw new IdempotencyConflictError(existing);
    }
  }

  const id = input.messageId ?? newId('msg');
  const createdAt = nowIso();
  const db = getDb();

  try {
    db.prepare(
      `INSERT INTO messages (
         id, room_id, sender_id, sender_kind, sender_display_name, text,
         reply_to_message_id, correlation_id, client_message_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.roomId,
      input.sender.id,
      input.sender.kind,
      input.sender.displayName ?? null,
      input.text,
      input.replyToMessageId ?? null,
      input.correlationId ?? null,
      input.clientMessageId ?? null,
      createdAt,
    );
  } catch (err) {
    // Race on unique idempotency index
    if (input.clientMessageId) {
      const existing = findByClientMessageId(input.roomId, input.clientMessageId);
      if (existing) throw new IdempotencyConflictError(existing);
    }
    throw err;
  }

  if (input.mentions?.length) {
    const stmt = db.prepare(
      `INSERT INTO message_mentions (
         message_id, mention_id, mention_kind, display_name, range_start, range_end
       ) VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const m of input.mentions) {
      stmt.run(
        id,
        m.id,
        m.kind,
        m.displayName ?? null,
        m.range?.start ?? null,
        m.range?.end ?? null,
      );
    }
  }

  return getMessageById(id)!;
}

export function listRoomMessages(
  roomId: string,
  limit = 50,
  before?: string,
): RoomMessage[] {
  const capped = Math.min(Math.max(limit, 1), 200);
  let messageRows: MessageRow[];
  if (before) {
    messageRows = rows<MessageRow>(
      getDb()
        .prepare(
          `SELECT * FROM messages
           WHERE room_id = ? AND created_at < ?
           ORDER BY created_at DESC
           LIMIT ?`,
        )
        .all(roomId, before, capped),
    );
  } else {
    messageRows = rows<MessageRow>(
      getDb()
        .prepare(
          `SELECT * FROM messages
           WHERE room_id = ?
           ORDER BY created_at DESC
           LIMIT ?`,
        )
        .all(roomId, capped),
    );
  }
  return messageRows.reverse().map(messageRowToRoomMessage);
}

/**
 * Permanently delete all durable messages in a room.
 * `message_mentions` cascade via FK. Clears `bot_sessions.last_seen_message_id`
 * for the room so those pointers are not left dangling (no FK on that column).
 * No reactions/attachments tables exist today.
 */
export function clearRoomMessages(roomId: string): number {
  const db = getDb();
  const now = nowIso();
  db.prepare(
    `UPDATE bot_sessions
     SET last_seen_message_id = NULL, updated_at = ?
     WHERE room_id = ? AND last_seen_message_id IS NOT NULL`,
  ).run(now, roomId);
  const result = db.prepare(`DELETE FROM messages WHERE room_id = ?`).run(roomId);
  return Number(result.changes ?? 0);
}
