/**
 * Watcher bot — watches a screenshot folder and posts meeting
 * transcripts to Minutes.
 *
 * Like Curatao, a Claude Code bot: deterministic harness watches the
 * folder (30s quiet-period batching, filename order, processed
 * ledger); conversion judgment goes to Claude Code through the
 * shared claude-code-bot runtime. Home: CHATAO_CLAUDE_PROVIDER=ollama
 * (local qwen3). Company: anthropic via .env. Never agentao.
 *
 * Screenshot folder: CHATAO_SCREENSHOT_DIR env >
 * ~/.chatao/config.json `screenshotDir` > <workdir>/screenshots
 * (workdir default ~/Taobots/taobot_watcher). First run baselines
 * screenshots already present (not posted);
 * WATCHER_PROCESS_EXISTING=1 processes the backlog instead.
 *
 * Env:
 *   CHATAO_BOT_TOKEN   (required to post; without it batches stay
 *                      pending and nothing is marked processed)
 *   CHATAO_ROOM_ID     (default room_seed_minutes)
 *   CHATAO_WS_URL / CHATAO_URL
 *   CHATAO_SCREENSHOT_DIR / CHATAO_CONFIG
 *   CHATAO_WORKDIR / CLAUDE_WORKDIR (default ~/Taobots/taobot_watcher)
 *   CHATAO_CLAUDE_PROVIDER=ollama|anthropic, CHATAO_CLAUDE_MODEL /
 *   CHATAO_CLAUDE_OLLAMA_BASE_URL, ANTHROPIC_*, CLAUDE_BIN /
 *   CLAUDE_STREAM / CLAUDE_TIMEOUT_MS /
 *   CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS / CLAUDE_MOCK
 *   WATCHER_QUIET_MS (default 30000) / WATCHER_SCAN_MS (5000) /
 *   WATCHER_PROCESS_EXISTING=1
 */
import type { MessageNewPayload } from '@chatao/protocol';
import { ChataoBot, shouldAutoAct } from '@chatao/sdk';
import { createClaudeRunner } from '@chatao/claude-code-bot-example/src/cli.js';
import { resolveScreenshotDir, resolveWorkdir } from './screenshot-dir.js';
import { Watcher, claudeModelLabel } from './watcher.js';

function envMs(name: string): number | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

const workdir = resolveWorkdir();
const screenshotDir = resolveScreenshotDir({ workdir });
const roomId = process.env.CHATAO_ROOM_ID?.trim() || 'room_seed_minutes';
const botToken = process.env.CHATAO_BOT_TOKEN?.trim();

// Conversion turns can be long (several screenshots); keep the
// 10-minute Claude default unless the operator set a timeout.
const probe = createClaudeRunner(process.env);

const quietMs = envMs('WATCHER_QUIET_MS');
const scanMs = envMs('WATCHER_SCAN_MS');
let dutyText = '';
let bot: ChataoBot | undefined;
let connected = false;

const watcher = new Watcher({
  screenshotDir,
  workdir,
  getDuty: () => dutyText,
  ...(quietMs !== undefined ? { quietMs } : {}),
  ...(scanMs !== undefined ? { scanMs } : {}),
  processExisting: process.env.WATCHER_PROCESS_EXISTING === '1',
  post: async (text) => {
    if (!bot || !connected) throw new Error('not connected to chatao');
    await bot.sendMessageAndWait({ roomId, text });
  },
});

function statusText(): string {
  const runner = createClaudeRunner(process.env);
  return [
    `Watcher status: watching \`${screenshotDir}\` via ${claudeModelLabel(runner)} (${runner.mode}), ` +
      `30s quiet-period batching, posting to Minutes.`,
    `Pending screenshots: ${watcher.pendingCount()}. Batches posted this run: ${watcher.postedThisRun}.`,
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
      implementation: 'claude-code',
      provider: probe.provider,
      ...(probe.model ? { model: probe.model } : {}),
      params: { mode: probe.mode, screenshotDir },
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
    dutyText = bot.getDuty();
    console.log(
      `[watcher] online as ${bot.getDisplayName()} (${bot.getBotId()}) autoAct=${bot.getAutoAct()} dutyChars=${dutyText.length}`,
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
  `[watcher] watching ${screenshotDir} runtime=${claudeModelLabel(probe)} mode=${probe.mode} ` +
    `workdir=${workdir} room=${roomId} pending=${watcher.pendingCount()}`,
);
if (probe.mode === 'mock') {
  console.warn(
    '[watcher] Claude Code unavailable (mock mode) — screenshots stay pending until a live runner appears',
  );
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    watcher.stop();
    process.exit(0);
  });
}
