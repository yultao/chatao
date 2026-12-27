import type { ActorRef, MessageMention, RoomMessage } from '@chatao/protocol';
import { getDb } from '../db/index.js';
import { row, rows } from '../db/sql.js';
import { newId, nowIso } from '../util/ids.js';
import {
  attachmentStorageNamesForMessages,
  attachmentStorageNamesForRoomMessages,
  linkAttachmentsToMessage,
  listAttachmentsForMessage,
  unlinkAttachmentFiles,
} from './attachments.js';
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
  /**
   * Ids of attachments uploaded to this room by the sender. Validated and
   * linked in the insert transaction; an invalid id rolls the send back
   * (AttachmentValidationError).
   */
  attachmentIds?: string[];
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

/** This bot already stored a reply to the inbound message. Stop; do not post again. */
export class ReplyAlreadySentError extends Error {
  constructor() {
    super('reply_already_sent');
    this.name = 'ReplyAlreadySentError';
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isUniqueConstraint(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string; errcode?: number }).code;
  const errcode = (err as { errcode?: number }).errcode;
  if (errcode === 19) return true;
  if (code === 'ERR_SQLITE_CONSTRAINT_UNIQUE' || code === 'SQLITE_CONSTRAINT_UNIQUE') {
    return true;
  }
  return /UNIQUE constraint failed/i.test(errorText(err));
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
    attachments: listAttachmentsForMessage(row.id),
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
  // One reply per bot per inbound message. Same transaction as the insert so a
  // failed send (constraint, crash) rolls the claim back and a retry can proceed.
  const claim =
    input.sender.kind === 'bot' && input.replyToMessageId
      ? { botId: input.sender.id, inboundMessageId: input.replyToMessageId }
      : undefined;

  try {
    db.exec('BEGIN IMMEDIATE');
    if (claim) {
      db.prepare(
        `INSERT INTO bot_reply_claims (bot_id, inbound_message_id, created_at)
         VALUES (?, ?, ?)`,
      ).run(claim.botId, claim.inboundMessageId, createdAt);
    }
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
    if (input.attachmentIds?.length) {
      linkAttachmentsToMessage({
        attachmentIds: input.attachmentIds,
        roomId: input.roomId,
        uploaderId: input.sender.id,
        messageId: id,
      });
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Transaction already closed.
    }
    if (isUniqueConstraint(err) && errorText(err).includes('bot_reply_claims')) {
      throw new ReplyAlreadySentError();
    }
    if (input.clientMessageId) {
      const existing = findByClientMessageId(input.roomId, input.clientMessageId);
      if (existing) throw new IdempotencyConflictError(existing);
    }
    throw err;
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
 * All durable messages in one collaboration segment (human root + bot
 * round), keyed by correlation id. The root itself may carry no
 * correlation_id (HTTP send without one) while bots reply with
 * correlation_id = root message id, so match `id = correlationId` too.
 */
export function listMessagesByCorrelation(
  roomId: string,
  correlationId: string,
): RoomMessage[] {
  const messageRows = rows<MessageRow>(
    getDb()
      .prepare(
        `SELECT * FROM messages
         WHERE room_id = ? AND (correlation_id = ? OR id = ?)
         ORDER BY created_at ASC, id ASC`,
      )
      .all(roomId, correlationId, correlationId),
  );
  return messageRows.map(messageRowToRoomMessage);
}

/**
 * Delete one durable message, or that message and every earlier one in the room.
 * Later messages stay. `message_mentions`, reply claims, and attachment
 * rows cascade via FK; attachment files are unlinked after the delete
 * commits (storage names collected first, while the rows still exist).
 * Does not touch `bot_sessions` (CLI `runtime_session_id` stays).
 * Returns the deleted ids, or `undefined` when that id is not in the room.
 */
export function deleteRoomMessages(
  roomId: string,
  messageId: string,
  scope: 'one' | 'earlier',
): string[] | undefined {
  const db = getDb();
  const target = row<MessageRow>(
    db.prepare(`SELECT * FROM messages WHERE id = ? AND room_id = ?`).get(messageId, roomId),
  );
  if (!target) return undefined;

  const ids =
    scope === 'one'
      ? [target.id]
      : rows<{ id: string }>(
          db
            .prepare(
              `SELECT id FROM messages
               WHERE room_id = ? AND (created_at < ? OR id = ?)
               ORDER BY created_at ASC, id ASC`,
            )
            .all(roomId, target.created_at, target.id),
        ).map((found) => found.id);

  const placeholders = ids.map(() => '?').join(', ');
  const storageNames = attachmentStorageNamesForMessages(ids);
  db.prepare(`DELETE FROM messages WHERE room_id = ? AND id IN (${placeholders})`).run(
    roomId,
    ...ids,
  );
  unlinkAttachmentFiles(storageNames);
  return ids;
}

/**
 * Permanently delete all durable messages in a room.
 * `message_mentions` and attachment rows cascade via FK; attachment files
 * are unlinked after the delete. Unattached uploads (not yet sent) stay.
 * Clears `bot_sessions.last_seen_message_id` for the room so those
 * pointers are not left dangling (no FK on that column).
 */
export function clearRoomMessages(roomId: string): number {
  const db = getDb();
  const now = nowIso();
  const storageNames = attachmentStorageNamesForRoomMessages(roomId);
  db.prepare(
    `UPDATE bot_sessions
     SET last_seen_message_id = NULL, updated_at = ?
     WHERE room_id = ? AND last_seen_message_id IS NOT NULL`,
  ).run(now, roomId);
  const result = db.prepare(`DELETE FROM messages WHERE room_id = ?`).run(roomId);
  unlinkAttachmentFiles(storageNames);
  return Number(result.changes ?? 0);
}
