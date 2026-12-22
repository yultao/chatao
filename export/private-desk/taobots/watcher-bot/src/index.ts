/**
 * Watcher bot — thin sensor for Minutes. Watches a screenshot
 * folder; on a batch of new screenshots it posts one hint to
 * Minutes (count + filenames + bare full paths + structured
 * @Reader; images render once, there) and Reader converts them
 * to transcript text only and hands off.
 * Watcher runs no model: no Claude Code, no provider switch.
 *
 * Screenshot folder: CHATAO_SCREENSHOT_DIR env >
 * ~/.chatao/config.json `screenshotDir` > <workdir>/screenshots
 * (workdir default ~/Taobots/taobot_watcher). First run baselines
 * screenshots already present (not posted);
 * WATCHER_PROCESS_EXISTING=1 hands the backlog to Reader instead.
 *
 * Env:
 *   CHATAO_BOT_TOKEN   (required to post; without it batches stay
 *                      pending and nothing is marked processed)
 *   CHATAO_ROOM_ID     (Minutes room id from provision)
 *   CHATAO_READER_ID   (live Reader bot id from provision)
 *   CHATAO_WS_URL / CHATAO_URL
 *   CHATAO_SCREENSHOT_DIR / CHATAO_CONFIG
 *   CHATAO_WORKDIR / CLAUDE_WORKDIR (default ~/Taobots/taobot_watcher)
 *   WATCHER_QUIET_MS (default 1000) / WATCHER_SCAN_MS (1000) /
 *   WATCHER_PROCESS_EXISTING=1
 */
import type { MessageNewPayload } from '@chatao/protocol';
import { ChataoBot, shouldAutoAct } from '@chatao/sdk';
import { resolveScreenshotDir, resolveWorkdir } from './screenshot-dir.js';
import { Watcher } from './watcher.js';

function envMs(name: string): number | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

const workdir = resolveWorkdir();
const screenshotDir = resolveScreenshotDir({ workdir });
const roomId = process.env.CHATAO_ROOM_ID?.trim();
if (!roomId) {
  console.error('[watcher] CHATAO_ROOM_ID is required (Minutes room id from provision)');
  process.exit(1);
}
const botToken = process.env.CHATAO_BOT_TOKEN?.trim();

const quietMs = envMs('WATCHER_QUIET_MS');
const scanMs = envMs('WATCHER_SCAN_MS');
let bot: ChataoBot | undefined;
let connected = false;

const watcher = new Watcher({
  screenshotDir,
  workdir,
  ...(quietMs !== undefined ? { quietMs } : {}),
  ...(scanMs !== undefined ? { scanMs } : {}),
  processExisting: process.env.WATCHER_PROCESS_EXISTING === '1',
  post: async (text) => {
    if (!bot || !connected) throw new Error('not connected to chatao');
    await bot.sendMessageAndWait({ roomId, text });
  },
});

function statusText(): string {
  return [
    `Watcher status: watching \`${screenshotDir}\`, ` +
      `1s quiet-period batching, handing new screenshots to Reader in Minutes.`,
    `Pending screenshots: ${watcher.pendingCount()}. Batches handed off this run: ${watcher.postedThisRun}.`,
    `Last action: ${watcher.lastAction}.`,
    'Configure the folder with `screenshotDir` in ~/.chatao/config.json or CHATAO_SCREENSHOT_DIR; ' +
      'unconfigured it is the bot workdir screenshots/ subfolder.',
  ].join('\n');
}

if (!botToken) {
  console.warn(
    '[watcher] CHATAO_BOT_TOKEN unset — watching, but batches stay pending until a token is set',
  );
} else {
  const wsUrl =
    process.env.CHATAO_WS_URL?.replace(/\/$/, '') ?? 'ws://127.0.0.1:8787/ws';
  const httpUrl = process.env.CHATAO_URL?.replace(/\/$/, '');
  bot = new ChataoBot({
    wsUrl,
    ...(httpUrl ? { httpUrl } : {}),
    botToken,
    runtime: {
      implementation: 'watcher-bot',
      params: { screenshotDir },
    },
    roomIds: [roomId],
  });

  bot.on('messageNew', async (_envelope, payload: MessageNewPayload) => {
    const botId = bot!.getBotId();
    if (!botId) return;
    const { message, collaborationDepth, autoActContext, roomAutoActPolicy } =
      payload;
    const decision = shouldAutoAct({
      botId,
      sender: message.sender,
      text: message.text,
      ...(message.mentions ? { mentions: message.mentions } : {}),
      ...(collaborationDepth !== undefined ? { collaborationDepth } : {}),
      botAutoAct: bot!.getAutoAct(),
      ...(roomAutoActPolicy ? { roomPolicy: roomAutoActPolicy } : {}),
      ...(autoActContext ? { autoActContext } : {}),
      hasInFlightTaskInRoom: false,
    });
    if (!decision.act) return;
    try {
      bot!.acknowledgeWake(message.roomId, message.id);
      await bot!.sendMessageAndWait({
        roomId: message.roomId,
        text: statusText(),
        replyToMessageId: message.id,
        correlationId: message.correlationId ?? message.id,
      });
    } catch (err) {
      console.error('[watcher] status reply failed', err);
    }
  });

  bot.on('error', (payload) => {
    console.error('[watcher] protocol error', payload.code, payload.message);
  });

  bot.start();
  try {
    await bot.waitUntilConnected();
    connected = true;
    console.log(
      `[watcher] online as ${bot.getDisplayName()} (${bot.getBotId()}) autoAct=${bot.getAutoAct()}`,
    );
  } catch (err) {
    console.warn(
      `[watcher] chat connect failed (${err instanceof Error ? err.message : String(err)}) — batches stay pending`,
    );
  }
}

try {
  watcher.start();
} catch (err) {
  console.error(`[watcher] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
console.log(
  `[watcher] watching ${screenshotDir} workdir=${workdir} room=${roomId} ` +
    `pending=${watcher.pendingCount()}`,
);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    watcher.stop();
    process.exit(0);
  });
}
