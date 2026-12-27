/**
 * Attachment mechanics, owned by the SDK so bot developers never
 * handle them: reply media path lines are uploaded and attached
 * transparently, and inbound attachments are downloaded into the
 * bot workdir with their local paths exposed on the turn.
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AttachmentRef } from '@chatao/protocol';
import { uploadAttachment } from './http.js';

/** Image/video extensions a reply path line may point at. */
export const MEDIA_MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

export function mimeTypeFor(filename: string): string | undefined {
  return MEDIA_MIME_TYPES[path.extname(filename).toLowerCase()];
}

/** Read a local media file and upload it; filename/mime derive from the path. */
export async function uploadAttachmentFile(
  httpUrl: string,
  botToken: string,
  roomId: string,
  filePath: string,
): Promise<AttachmentRef> {
  const filename = path.basename(filePath);
  const mimeType = mimeTypeFor(filename);
  if (!mimeType) {
    throw new Error(`unsupported attachment type: ${filename}`);
  }
  const data = await readFile(filePath);
  return uploadAttachment(httpUrl, botToken, roomId, {
    filename,
    mimeType,
    data,
  });
}

/**
 * What a bot reply method may return: plain text, or the SDK's
 * BotReply (text plus the ids of attachments already uploaded to
 * the room). Matches the SDK ReplyMethod return, so index.ts
 * passes `reply` to startBot with no cast.
 */

/**
 * A line that is exactly one absolute path to a media file
 * (optionally backtick-wrapped) — the shape duties tell bots to
 * post screenshot/video evidence in. Returns the path or undefined.
 * Existence is checked by the caller.
 */
export function mediaPathLine(line: string): string | undefined {
  let candidate = line.trim();
  if (
    candidate.length > 2 &&
    candidate.startsWith('`') &&
    candidate.endsWith('`')
  ) {
    candidate = candidate.slice(1, -1).trim();
  }
  if (!path.isAbsolute(candidate)) return undefined;
  if (!mimeTypeFor(candidate)) return undefined;
  return candidate;
}

export interface AttachReplyMediaInput {
  text: string;
  /** Upload one local file to the reply's room. */
  upload: (filePath: string) => Promise<AttachmentRef>;
  /** Injectable for tests; defaults to fs stat isFile. */
  isFile?: (filePath: string) => Promise<boolean>;
  log?: (msg: string) => void;
}

/**
 * Turn media path lines in a bot reply into room attachments:
 * upload each existing image/video file named on its own line,
 * strip those lines from the text, and return text + attachmentIds
 * for the SDK to post as one message. A path that does not exist,
 * or whose upload fails, keeps its line unchanged — the room still
 * sees where the evidence lives. No media lines (or none uploaded)
 * returns the text untouched as a plain string, so empty replies
 * stay silent exactly as before.
 */
export async function attachReplyMedia(
  input: AttachReplyMediaInput,
): Promise<string | { text: string; attachmentIds: string[] }> {
  const lines = input.text.split('\n');
  const candidates = new Map<string, number[]>();
  lines.forEach((line, i) => {
    const filePath = mediaPathLine(line);
    if (!filePath) return;
    const at = candidates.get(filePath) ?? [];
    at.push(i);
    candidates.set(filePath, at);
  });
  if (!candidates.size) return input.text;

  const upload = input.upload;
  const isFile =
    input.isFile ??
    (async (filePath: string) => {
      try {
        return (await stat(filePath)).isFile();
      } catch {
        return false;
      }
    });
  const log = input.log ?? ((msg: string) => console.warn(msg));

  const attachmentIds: string[] = [];
  const uploadedNames: string[] = [];
  const strip = new Set<number>();
  for (const [filePath, at] of candidates) {
    if (!(await isFile(filePath))) continue;
    try {
      const attachment = await upload(filePath);
      attachmentIds.push(attachment.id);
      uploadedNames.push(path.basename(filePath));
      for (const i of at) strip.add(i);
    } catch (err) {
      log(
        `[chatao-sdk] attachment upload failed for ${filePath}, keeping path line: ` +
          `${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  if (!attachmentIds.length) return input.text;

  const text = lines
    .filter((_, i) => !strip.has(i))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return {
    // A reply that was only path lines still needs a body.
    text: text || uploadedNames.join(', '),
    attachmentIds,
  };
}

export interface MaterializedAttachment {
  attachment: AttachmentRef;
  /** Absolute local path under `<workdir>/attachments/`. */
  filePath: string;
}

export interface FailedAttachment {
  attachment: AttachmentRef;
  error: string;
}

export interface MaterializedTurnAttachments {
  /** Downloaded files, filename order. */
  files: MaterializedAttachment[];
  /** Attachments whose download/write failed, filename order. */
  failures: FailedAttachment[];
}

/** Filename order, matching Watcher's batch order; id breaks ties. */
function byFilename(a: AttachmentRef, b: AttachmentRef): number {
  return a.filename.localeCompare(b.filename) || a.id.localeCompare(b.id);
}

/**
 * On-disk name for an attachment: the original filename, flattened
 * to a basename (never a path), with control characters removed.
 * A name already used in this batch gets `-2`, `-3`, … before the
 * extension so two same-named screenshots never overwrite each
 * other; a later turn reusing the name overwrites with fresh bytes.
 */
export function localAttachmentName(
  filename: string,
  used: ReadonlySet<string>,
): string {
  let name = path
    .basename(filename.replace(/\\/g, '/'))
    .replace(/[\u0000-\u001f\u007f]/g, '_')
    .trim();
  if (!name || name === '.' || name === '..') name = 'file';
  if (!used.has(name)) return name;
  const ext = path.extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  for (let n = 2; ; n += 1) {
    const candidate = `${stem}-${n}${ext}`;
    if (!used.has(candidate)) return candidate;
  }
}

/**
 * Download every attachment on the waking message into
 * `<workdir>/attachments/`, in filename order.
 */
export async function materializeTurnAttachments(
  attachments: AttachmentRef[],
  workdir: string,
  download: (attachment: string | AttachmentRef) => Promise<{ data: Uint8Array }>,
): Promise<MaterializedTurnAttachments> {
  const files: MaterializedAttachment[] = [];
  const failures: FailedAttachment[] = [];
  const sorted = [...attachments].sort(byFilename);
  if (!sorted.length) return { files, failures };

  const dir = path.join(workdir, 'attachments');
  const used = new Set<string>();
  for (const attachment of sorted) {
    try {
      const { data } = await download(attachment);
      await mkdir(dir, { recursive: true });
      const name = localAttachmentName(attachment.filename, used);
      used.add(name);
      const filePath = path.join(dir, name);
      await writeFile(filePath, data);
      files.push({ attachment, filePath });
    } catch (err) {
      failures.push({
        attachment,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { files, failures };
}

/**
 * Prompt context naming the downloaded files for Claude's Read
 * tool, in filename order. Empty string when the waking message
 * carried no attachments. The paths are for reading only: a media
 * path line in the reply would be re-uploaded and re-attached by
 * the runtime, so the prompt says never to post them.
 */
export function attachmentPromptContext(
  materialized: MaterializedTurnAttachments,
): string {
  const { files, failures } = materialized;
  if (!files.length && !failures.length) return '';
  const lines: string[] = [];
  if (files.length) {
    lines.push(
      'Attachments on the message that woke you were downloaded to this bot\'s workdir. ' +
        'Read each of these local files, in this filename order, before answering:',
      ...files.map(
        ({ attachment, filePath }) =>
          `- ${filePath} (${attachment.filename}, ${attachment.mimeType}, ${attachment.sizeBytes} bytes)`,
      ),
      'These paths are for reading only. Never put one of these paths in your reply, ' +
        'on its own line or otherwise: the screenshots already arrived as attachments once, ' +
        'and a path in your reply would attach them again.',
    );
  }
  if (failures.length) {
    lines.push(
      'These attachments on the message that woke you could not be downloaded, so you cannot read them. ' +
        'Say so plainly for each instead of guessing at their contents:',
      ...failures.map(
        ({ attachment, error }) => `- ${attachment.filename}: ${error}`,
      ),
    );
  }
  return lines.join('\n');
}
