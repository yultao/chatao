/**
 * Curatao bot — files auto-exported timeline segments from
 * <exportDir>/_inbox into existing project folders.
 *
 * The chatao server is a pure chatroom (no LLM): it captures segments
 * to _inbox with `classification: null`. Curatao is a Claude Code bot
 * like George's other Claude bots: a deterministic harness watches
 * _inbox and does all mechanical work; the folder/confidence judgment
 * goes to Claude Code through the shared claude-code-bot runtime.
 * Home: CHATAO_CLAUDE_PROVIDER=ollama (Claude Code launched on local
 * Ollama, qwen3 default). Company: anthropic via .env. Same
 * per-machine pattern as Devs/Minutes/etc. — no direct model API
 * calls here, and never agentao (the company machine has none).
 * See curatao.ts for the filing rules.
 *
 * Room membership (Robotao, mention-only) is identity/visibility: the
 * real work is the _inbox watcher, not chat. Mentioned, Curatao
 * replies with a filing status report (no Claude call). Without
 * CHATAO_BOT_TOKEN it still watches and files, just offline in roster
 * (and without the server-row duty in its classification prompt).
 *
 * Env:
 *   CHATAO_BOT_TOKEN   (optional — roster presence + mention replies)
 *   CHATAO_ROOM_ID     (optional — durable invite memberships auto-join)
 *   CHATAO_WS_URL      (optional, default ws://127.0.0.1:8787/ws)
 *   CHATAO_URL         (optional — HTTP origin; derived from WS URL)
 *   CHATAO_CLAUDE_PROVIDER=ollama|anthropic, CHATAO_CLAUDE_MODEL /
 *   CHATAO_CLAUDE_OLLAMA_BASE_URL (ollama), ANTHROPIC_* (anthropic),
 *   CLAUDE_BIN / CLAUDE_WORKDIR / CHATAO_WORKDIR / CLAUDE_STREAM /
 *   CLAUDE_TIMEOUT_MS / CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS /
 *   CLAUDE_MOCK — exactly the claude-code-bot env (see its cli.ts).
 *   start-all launches Curatao like the other Claude bots: workdir
 *   $TAOBOT_HOME/taobot_curatao with MCP config written there (empty
 *   server map, no skills — classification needs no tools).
 *   CHATAO_EXPORT_DIR / CHATAO_CONFIG
 *                      (export dir, resolved exactly like the server:
 *                      env > ~/.chatao/config.json exportDir >
 *                      ~/.chatao/exports)
 *   CURATAO_SETTLE_MS / CURATAO_SCAN_MS (optional watcher tuning)
 */
import type { MessageNewPayload } from '@chatao/protocol';
import { ChataoBot, shouldAutoAct } from '@chatao/sdk';
import { createClaudeRunner } from '@chatao/claude-code-bot-example/src/cli.js';
import { Curatao, INBOX, claudeModelLabel } from './curatao.js';
import { resolveExportDir } from './export-dir.js';

function envMs(name: string): number | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

const exportDir = resolveExportDir();
const settleMs = envMs('CURATAO_SETTLE_MS');
const scanMs = envMs('CURATAO_SCAN_MS');

// Classification turns are short; do not inherit the 10-minute Claude
// default unless the operator set CLAUDE_TIMEOUT_MS explicitly.
const runnerEnv: NodeJS.ProcessEnv = {
  ...process.env,
  CLAUDE_TIMEOUT_MS: process.env.CLAUDE_TIMEOUT_MS?.trim() || '180000',
};
const probe = createClaudeRunner(runnerEnv);

// Standing duty comes from the server bots row after connect; the
// harness prompt includes it when available (data ownership: a rename
// or duty edit in the client is DB-owned and never forced back).
let dutyText = '';

const curatao = new Curatao({
  exportDir,
  env: runnerEnv,
  getDuty: () => dutyText,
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
  `[curatao] watching ${exportDir}/${INBOX} runtime=${claudeModelLabel(probe)} ` +
    `mode=${probe.mode} workdir=${probe.workdir} ` +
    `folders=${curatao.listProjectFolders().join(',') || '(none yet)'} ` +
    `pending=${curatao.pendingCount()}`,
);
if (probe.mode === 'mock') {
  console.warn(
    '[curatao] Claude Code unavailable (mock mode: CLAUDE_MOCK set or claude CLI missing) — segments stay in _inbox with backoff until a live runner appears',
  );
}

function statusText(): string {
  const runner = createClaudeRunner(runnerEnv);
  const folders = curatao.listProjectFolders();
  return [
    `Curatao status: watching \`${exportDir}/${INBOX}\` via ${claudeModelLabel(runner)} (${runner.mode}).`,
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
      implementation: 'claude-code',
      provider: probe.provider,
      ...(probe.model ? { model: probe.model } : {}),
      params: { mode: probe.mode, exportDir },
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
    dutyText = bot.getDuty();
    console.log(
      `[curatao] online as ${bot.getDisplayName()} (${bot.getBotId()}) autoAct=${bot.getAutoAct()} rooms=${bot.getDesiredRooms().join(',') || '(none)'} dutyChars=${dutyText.length}`,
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
