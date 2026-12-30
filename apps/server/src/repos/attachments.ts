import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { attachmentKindForMimeType, type AttachmentRef } from '@chatao/protocol';
import { expandPath } from '../config-file.js';
import { getDb } from '../db/index.js';
import { row, rows } from '../db/sql.js';
import { newId, nowIso } from '../util/ids.js';

/**
 * Attachment metadata rows + the files behind them.
 *
 * Bytes live in the attachments dir named by `CHATAO_ATTACHMENTS_DIR`
 * (required, no default). The on-disk
 * name (`storage_name`) is server-generated (the attachment id) — the
 * uploader's filename is display metadata only, never a path.
 *
 * Lifecycle: upload creates row + file with `message_id` NULL; the
 * message send that names the id links it (same transaction as the
 * message insert). Deleting messages/a room deletes rows and unlinks
 * files. Anything left over (never-sent uploads, files with no row,
 * rows whose file vanished) is removed by the startup orphan sweep.
 */

export interface AttachmentRow {
  id: string;
  room_id: string;
  message_id: string | null;
  uploader_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  storage_name: string;
  created_at: string;
}

/** An attachment id named on a message send cannot be linked to that message. */
export class AttachmentValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AttachmentValidationError';
  }
}

export function attachmentsDir(): string {
  const dir = process.env.CHATAO_ATTACHMENTS_DIR?.trim();
  if (!dir) {
    throw new Error(
      'missing required configuration: CHATAO_ATTACHMENTS_DIR. ' +
        'Set it in the environment (launch script / docker compose / .env). ' +
        'There is no default.',
    );
  }
  return expandPath(dir, os.homedir());
}

/** Absolute path of a stored file. `storageName` is server-generated; basename is belt-and-braces. */
export function attachmentFilePath(storageName: string): string {
  return path.join(attachmentsDir(), path.basename(storageName));
}

export function attachmentRowToRef(found: AttachmentRow): AttachmentRef {
  return {
    id: found.id,
    filename: found.filename,
    mimeType: found.mime_type,
    sizeBytes: found.size_bytes,
    kind: attachmentKindForMimeType(found.mime_type),
  };
}

export function getAttachmentById(id: string): AttachmentRow | undefined {
  return row<AttachmentRow>(
    getDb().prepare(`SELECT * FROM attachments WHERE id = ?`).get(id),
  );
}

/** Attachments linked to one message, in upload order. */
export function listAttachmentsForMessage(messageId: string): AttachmentRef[] {
  return rows<AttachmentRow>(
    getDb()
      .prepare(
        `SELECT * FROM attachments WHERE message_id = ? ORDER BY created_at ASC, id ASC`,
      )
      .all(messageId),
  ).map(attachmentRowToRef);
}

/**
 * Store one uploaded file: write bytes, then insert the (unattached) row.
 * If the row insert fails the file is removed again, so a failed upload
 * leaves neither behind.
 */
export function createAttachment(input: {
  roomId: string;
  uploaderId: string;
  filename: string;
  mimeType: string;
  bytes: Buffer;
}): AttachmentRef {
  const id = newId('att');
  const storageName = id;
  fs.mkdirSync(attachmentsDir(), { recursive: true });
  const filePath = attachmentFilePath(storageName);
  fs.writeFileSync(filePath, input.bytes, { flag: 'wx' });
  try {
    getDb()
      .prepare(
        `INSERT INTO attachments (
           id, room_id, message_id, uploader_id, filename, mime_type,
           size_bytes, storage_name, created_at
         ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.roomId,
        input.uploaderId,
        input.filename,
        input.mimeType,
        input.bytes.length,
        storageName,
        nowIso(),
      );
  } catch (err) {
    unlinkQuietly(filePath);
    throw err;
  }
  return attachmentRowToRef(getAttachmentById(id)!);
}

/**
 * Validate and link uploaded attachments to a just-inserted message.
 * Runs inside the caller's transaction (message insert): any failure
 * throws AttachmentValidationError and the whole send rolls back, so a
 * message never lands without the attachments it named (or vice versa).
 * Each id must exist, belong to this room, have been uploaded by the
 * sender, and still be unattached.
 */
export function linkAttachmentsToMessage(input: {
  attachmentIds: readonly string[];
  roomId: string;
  uploaderId: string;
  messageId: string;
}): void {
  const ids = [...new Set(input.attachmentIds)];
  if (!ids.length) return;
  const db = getDb();
  const select = db.prepare(`SELECT * FROM attachments WHERE id = ?`);
  for (const id of ids) {
    const found = row<AttachmentRow>(select.get(id));
    if (!found) {
      throw new AttachmentValidationError(`Attachment not found: ${id}`);
    }
    if (found.room_id !== input.roomId) {
      throw new AttachmentValidationError(`Attachment ${id} belongs to another room`);
    }
    if (found.uploader_id !== input.uploaderId) {
      throw new AttachmentValidationError(`Attachment ${id} was uploaded by someone else`);
    }
    if (found.message_id !== null) {
      throw new AttachmentValidationError(`Attachment ${id} is already attached to a message`);
    }
  }
  const update = db.prepare(
    `UPDATE attachments SET message_id = ? WHERE id = ? AND message_id IS NULL`,
  );
  for (const id of ids) {
    const result = update.run(input.messageId, id);
    if (Number(result.changes ?? 0) !== 1) {
      throw new AttachmentValidationError(`Attachment ${id} is already attached to a message`);
    }
  }
}

/**
 * Wire shape check for `attachmentIds` on a message send (HTTP body or WS
 * payload): absent → undefined, array of non-empty strings → the ids,
 * anything else → null (caller rejects as invalid_payload).
 */
export function parseAttachmentIds(raw: unknown): string[] | undefined | null {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > 100) return null;
  if (!raw.every((id) => typeof id === 'string' && id.length > 0)) return null;
  return raw as string[];
}

function storageNamesWhere(where: string, params: readonly string[]): string[] {
  return rows<{ storage_name: string }>(
    getDb().prepare(`SELECT storage_name FROM attachments WHERE ${where}`).all(...params),
  ).map((found) => found.storage_name);
}

/** Storage names of attachments linked to any of these messages (collect before deleting). */
export function attachmentStorageNamesForMessages(messageIds: readonly string[]): string[] {
  if (!messageIds.length) return [];
  const placeholders = messageIds.map(() => '?').join(', ');
  return storageNamesWhere(`message_id IN (${placeholders})`, [...messageIds]);
}

/** Storage names of every attachment in a room, attached or not (room deletion). */
export function attachmentStorageNamesForRoom(roomId: string): string[] {
  return storageNamesWhere(`room_id = ?`, [roomId]);
}

/**
 * Storage names of a room's message-linked attachments (history clear).
 * Unattached uploads survive a clear: the sender may still be composing.
 */
export function attachmentStorageNamesForRoomMessages(roomId: string): string[] {
  return storageNamesWhere(`room_id = ? AND message_id IS NOT NULL`, [roomId]);
}

/** Best-effort unlink of stored files; missing files are fine. */
export function unlinkAttachmentFiles(storageNames: readonly string[]): void {
  for (const storageName of storageNames) {
    unlinkQuietly(attachmentFilePath(storageName));
  }
}

function unlinkQuietly(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch {
    // Already gone (or never written) — deletion is still complete.
  }
}

/**
 * Startup orphan sweep. Removes, in order:
 * - rows never linked to a message (uploaded, never sent) + their files;
 * - rows whose file is missing from disk;
 * - files in the attachments dir with no row.
 * Returns counts for the startup log. Run before serving traffic so no
 * in-flight upload can be swept from under its sender.
 */
export function sweepOrphanAttachments(): { removedRows: number; removedFiles: number } {
  const db = getDb();
  const dir = attachmentsDir();
  let removedRows = 0;
  let removedFiles = 0;

  const unattached = rows<AttachmentRow>(
    db.prepare(`SELECT * FROM attachments WHERE message_id IS NULL`).all(),
  );
  for (const found of unattached) {
    db.prepare(`DELETE FROM attachments WHERE id = ?`).run(found.id);
    removedRows += 1;
    if (fs.existsSync(attachmentFilePath(found.storage_name))) {
      unlinkQuietly(attachmentFilePath(found.storage_name));
      removedFiles += 1;
    }
  }

  const remaining = rows<AttachmentRow>(db.prepare(`SELECT * FROM attachments`).all());
  const knownStorageNames = new Set<string>();
  for (const found of remaining) {
    if (!fs.existsSync(attachmentFilePath(found.storage_name))) {
      db.prepare(`DELETE FROM attachments WHERE id = ?`).run(found.id);
      removedRows += 1;
    } else {
      knownStorageNames.add(path.basename(found.storage_name));
    }
  }

  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    entries = []; // No attachments dir yet: nothing uploaded, nothing to sweep.
  }
  for (const entry of entries) {
    if (!entry.isFile() || knownStorageNames.has(entry.name)) continue;
    unlinkQuietly(path.join(dir, entry.name));
    removedFiles += 1;
  }

  return { removedRows, removedFiles };
}
