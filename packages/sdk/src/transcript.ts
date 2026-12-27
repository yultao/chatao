import type { RoomMessage } from '@chatao/protocol';

export interface TranscriptFormatOptions {
  /** This bot's id; its own messages are labelled "You". */
  selfId?: string;
  /** Message that woke the bot; labelled as the latest message when included. */
  latestMessageId?: string;
  /**
   * Drop the latest message from the transcript because the caller presents
   * it separately as the trigger. Default false.
   */
  excludeLatest?: boolean;
  /** Keep only the most recent N messages. Default: all given. */
  limit?: number;
}

/** Annotated mention tokens are routing machinery, not prose to imitate. */
function stripAnnotatedMentions(text: string): string {
  return text.replace(/@([^\s(@]+)\s*\(id=[^\s)]+\s+kind=(?:bot|user|system)\)/g, '@$1');
}

/**
 * Format cached room messages for an LLM prompt, oldest to newest.
 *
 * The header states the round rule once: messages after the bot's own
 * last message are the current round, earlier ones are context only.
 * What the bot does with them is its standing duty — this helper only
 * supplies the inputs.
 */
export function formatRoomTranscriptForPrompt(
  messages: readonly RoomMessage[],
  opts: TranscriptFormatOptions = {},
): string {
  let rows = [...messages];
  if (opts.excludeLatest && opts.latestMessageId) {
    rows = rows.filter((message) => message.id !== opts.latestMessageId);
  }
  if (opts.limit !== undefined && opts.limit >= 0) {
    rows = opts.limit === 0 ? [] : rows.slice(-opts.limit);
  }
  if (!rows.length) {
    return 'Room transcript: (no earlier messages in this room)';
  }
  const lines = rows.map((message) => {
    const name = message.sender.displayName?.trim() || message.sender.id;
    const who =
      opts.selfId && message.sender.id === opts.selfId
        ? `You (${name}, ${message.sender.kind})`
        : `${name} (${message.sender.kind})`;
    const latest =
      opts.latestMessageId && message.id === opts.latestMessageId
        ? ' [latest message]'
        : '';
    const text = stripAnnotatedMentions(message.text).trim();
    const indented = text.split('\n').join('\n  ');
    const attachments = message.attachments?.length
      ? ` [attachments: ${message.attachments
          .map((a) => `${a.filename} (${a.kind}, ${a.mimeType}, ${a.sizeBytes} bytes)`)
          .join(', ')}]`
      : '';
    return `[${who}]${latest} ${indented}${attachments}`;
  });
  return [
    'Room transcript (oldest to newest). Messages after your own last message are the current round; earlier messages are context only.',
    ...lines,
  ].join('\n');
}
