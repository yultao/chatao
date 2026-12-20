/**
 * Curatao bot — files auto-exported timeline segments from
 * <exportDir>/_inbox into existing project folders.
 *
 * The chatao server is a pure chatroom (no LLM): it captures segments
 * to _inbox with `classification: null`. This independent process is
 * the intelligence. It watches _inbox, classifies each segment with a
 * local model, and moves confident filings into existing folders —
 * never inventing one. See curatao.ts for the filing rules.
 *
 * Room membership (Robotao, mention-only) is identity/visibility: the
 * real work is the _inbox watcher, not chat. Mentioned, Curatao
 * replies with a filing status report (no model call). Without
 * CHATAO_BOT_TOKEN it still watches and files, just offline in roster.
 *
 * Env:
 *   CHATAO_BOT_TOKEN   (optional — roster presence + mention replies)
 *   CHATAO_ROOM_ID     (optional — durable invite memberships auto-join)
 *   CHATAO_WS_URL      (optional, default ws://127.0.0.1:8787/ws)
 *   CHATAO_URL         (optional — HTTP origin; derived from WS URL)
 *   CURATAO_OPENAI_BASE_URL / CURATAO_OPENAI_MODEL /
 *   CURATAO_OPENAI_API_KEY
 *                      (optional; win over OPENAI_*; default local
 *                      Ollama http://127.0.0.1:11434/v1, model qwen3)
 *   OPENAI_BASE_URL / OPENAI_MODEL / OPENAI_API_KEY
 *                      (fallback, following the other taobots;
 *                      start-all unsets the shared block for this
 *                      process so the company gateway is never used
 *                      silently — set CURATAO_* to point elsewhere)
 *   CHATAO_EXPORT_DIR / CHATAO_CONFIG
 *                      (export dir, resolved exactly like the server:
 *                      env > ~/.chatao/config.json exportDir >
 *                      ~/.chatao/exports)
 *   CURATAO_SETTLE_MS / CURATAO_SCAN_MS (optional watcher tuning)
 */
import type { MessageNewPayload } from '@chatao/protocol';
import { ChataoBot, shouldAutoAct } from '@chatao/sdk';
import { Curatao, INBOX } from './curatao.js';
import { resolveExportDir } from './export-dir.js';

function envFirst(...names: string[]): string | undefined {
  for (const name of names) {
    const v = process.env[name]?.trim();
    if (v) return v;
  }
  return undefined;
}

function envMs(name: string): number | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

const exportDir = resolveExportDir();
const baseUrl =
  envFirst('CURATAO_OPENAI_BASE_URL', 'OPENAI_BASE_URL') ??
  'http://127.0.0.1:11434/v1';
const model = envFirst('CURATAO_OPENAI_MODEL', 'OPENAI_MODEL') ?? 'qwen3';
const apiKey = envFirst('CURATAO_OPENAI_API_KEY', 'OPENAI_API_KEY');
const settleMs = envMs('CURATAO_SETTLE_MS');
const scanMs = envMs('CURATAO_SCAN_MS');

const curatao = new Curatao({
  exportDir,
  baseUrl,
  model,
  ...(apiKey ? { apiKey } : {}),
  ...(settleMs !== undefined ? { settleMs } : {}),
  ...(scanMs !== undefined ? { scanMs } : {}),
});

try {
  curatao.start();
} catch (err) {
  console.error(`[curatao] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
console.log(
  `[curatao] watching ${exportDir}/${INBOX} model=${model} base=${baseUrl} ` +
    `folders=${curatao.listProjectFolders().join(',') || '(none yet)'} ` +
    `pending=${curatao.pendingCount()}`,
);

function statusText(): string {
  const folders = curatao.listProjectFolders();
  return [
    `Curatao status: watching \`${exportDir}/${INBOX}\` with ${model} (${baseUrl}).`,
    `Project folders: ${folders.length ? folders.join(', ') : '(none yet — segments stay in _inbox)'}.`,
    `Pending in _inbox: ${curatao.pendingCount()}. Filed this run: ${curatao.filedThisRun}.`,
    `Last action: ${curatao.lastAction}.`,
    'Confident filings (confidence >= 0.7 into an existing folder) move automatically; the rest stay in _inbox with the attempt recorded in frontmatter.',
  ].join('\n');
}

const botToken = process.env.CHATAO_BOT_TOKEN?.trim();
if (!botToken) {
  console.warn(
    '[curatao] CHATAO_BOT_TOKEN unset — filing watcher only, no roster presence',
  );
} else {
  const wsUrl =
    process.env.CHATAO_WS_URL?.replace(/\/$/, '') ?? 'ws://127.0.0.1:8787/ws';
  const httpUrl = process.env.CHATAO_URL?.replace(/\/$/, '');
  const roomId = process.env.CHATAO_ROOM_ID?.trim() || undefined;

  const bot = new ChataoBot({
    wsUrl,
    ...(httpUrl ? { httpUrl } : {}),
    botToken,
    runtime: {
      implementation: 'curatao',
      model,
      provider: baseUrl.includes(':11434') ? 'ollama' : 'openai',
      params: { exportDir },
    },
    ...(roomId ? { roomIds: [roomId] } : {}),
  });

  bot.on('messageNew', async (_envelope, payload: MessageNewPayload) => {
    const botId = bot.getBotId();
    if (!botId) return;
    const { message, collaborationDepth, autoActContext, roomAutoActPolicy } =
      payload;
    const decision = shouldAutoAct({
      botId,
      sender: message.sender,
      text: message.text,
      ...(message.mentions ? { mentions: message.mentions } : {}),
      ...(collaborationDepth !== undefined ? { collaborationDepth } : {}),
      botAutoAct: bot.getAutoAct(),
      ...(roomAutoActPolicy ? { roomPolicy: roomAutoActPolicy } : {}),
      ...(autoActContext ? { autoActContext } : {}),
      hasInFlightTaskInRoom: false,
    });
    // Mention-only by seed; shouldAutoAct also honours room policy.
    if (!decision.act) return;
    try {
      bot.acknowledgeWake(message.roomId, message.id);
      await bot.sendMessageAndWait({
        roomId: message.roomId,
        text: statusText(),
        replyToMessageId: message.id,
        correlationId: message.correlationId ?? message.id,
      });
    } catch (err) {
      console.error('[curatao] status reply failed', err);
    }
  });

  bot.on('error', (payload) => {
    console.error('[curatao] protocol error', payload.code, payload.message);
  });

  bot.start();
  try {
    await bot.waitUntilConnected();
    console.log(
      `[curatao] online as ${bot.getDisplayName()} (${bot.getBotId()}) autoAct=${bot.getAutoAct()} rooms=${bot.getDesiredRooms().join(',') || '(none)'}`,
    );
  } catch (err) {
    // Filing must not depend on the chatroom being up.
    console.warn(
      `[curatao] chat connect failed (${err instanceof Error ? err.message : String(err)}) — watcher keeps filing`,
    );
  }
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    curatao.stop();
    process.exit(0);
  });
}
