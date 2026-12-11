/**
 * Claude Code bot smoke.
 *
 * Default:
 *   - If `claude` is missing and CLAUDE_MOCK is unset → exit 0 SKIP
 *   - If CLAUDE_MOCK=1 → mock CLI → event.publish (+ stream statuses) → message.send
 *   - If CLI present and CLAUDE_SMOKE_LIVE=1 → live `claude -p` path
 *   - If CLI present without LIVE → mock Protocol path (safe default)
 *
 * If the server is unreachable: exit 0 with an honest SKIP.
 *
 * Usage (server must be running for the Protocol path):
 *   npm run smoke -w @chatao/claude-code-bot-example
 */
import {
  MessageTypes,
  type Envelope,
  type EventNewPayload,
  type MessageNewPayload,
  type RoomJoinedPayload,
} from '@chatao/protocol';
import {
  ChataoBot,
  getBotSession,
  shouldAutoAct,
  upsertBotSession,
} from '@chatao/sdk';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import {
  createClaudeRunner,
  isClaudeCliAvailable,
  resolveClaudeBin,
} from '../src/cli.js';

const BASE = process.env.CHATAO_URL ?? 'http://127.0.0.1:8787';
const WS_BASE = BASE.replace(/^http/, 'ws');

async function api<T>(
  path: string,
  opts: { method?: string; body?: unknown; token?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const init: RequestInit = {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers,
  };
  if (opts.body !== undefined) {
    init.body = JSON.stringify(opts.body);
  }
  const res = await fetch(`${BASE}${path}`, init);
  const json = (await res.json()) as T & { error?: string; message?: string };
  if (!res.ok) {
    throw new Error(`${opts.method ?? 'GET'} ${path} → ${res.status} ${JSON.stringify(json)}`);
  }
  return json;
}

function envelope(type: string, payload: unknown, extra?: { roomId?: string }): Envelope {
  return {
    id: randomUUID(),
    type: type as Envelope['type'],
    timestamp: new Date().toISOString(),
    payload,
    ...(extra?.roomId ? { roomId: extra.roomId } : {}),
  };
}

function connectUserWs(token: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/ws?token=${encodeURIComponent(token)}`);
    const timer = setTimeout(() => reject(new Error('WS connect timeout')), 5_000);
    ws.once('open', () => {
      clearTimeout(timer);
      resolve(ws);
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function waitForType<T>(
  ws: WebSocket,
  type: string,
  predicate?: (msg: Envelope<string, T>) => boolean,
  timeoutMs = 60_000,
): Promise<Envelope<string, T>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timeout waiting for ${type}`));
    }, timeoutMs);

    function onMessage(data: WebSocket.RawData) {
      try {
        const msg = JSON.parse(data.toString('utf8')) as Envelope<string, T>;
        if (msg.type === type && (!predicate || predicate(msg))) {
          cleanup();
          resolve(msg);
        }
        if (msg.type === MessageTypes.Error) {
          cleanup();
          reject(
            new Error(`Server error while waiting for ${type}: ${JSON.stringify(msg.payload)}`),
          );
        }
      } catch {
        // ignore non-json
      }
    }

    function cleanup() {
      clearTimeout(timer);
      ws.off('message', onMessage);
    }

    ws.on('message', onMessage);
  });
}

async function serverReachable(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(3_000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const bin = resolveClaudeBin();
  const cliOk = isClaudeCliAvailable(bin);
  const forceMock =
    process.env.CLAUDE_MOCK === '1' || process.env.CLAUDE_MOCK === 'true';
  const wantLive = process.env.CLAUDE_SMOKE_LIVE === '1' && cliOk;

  // Honest SKIP when the binary is missing unless the optional mock path is requested.
  if (!cliOk && !forceMock) {
    console.log(
      `SKIP: Claude Code CLI not available (bin=${bin}). Install \`claude\` or set CLAUDE_MOCK=1 for the optional mock Protocol path.`,
    );
    return;
  }

  // Safe default: mock Protocol path unless LIVE + CLI.
  if (!wantLive) {
    process.env.CLAUDE_MOCK = '1';
    process.env.CLAUDE_STREAM = process.env.CLAUDE_STREAM?.trim() || '1';
    console.log(
      'Using mock Claude CLI stream (set CLAUDE_SMOKE_LIVE=1 with `claude` on PATH for live)',
    );
  } else {
    console.log('Using live Claude Code CLI');
  }

  if (!(await serverReachable())) {
    console.log(
      'SKIP: Chatao server not reachable at',
      BASE,
      '— start with `npm run dev:server` then re-run smoke:claude-code',
    );
    return;
  }

  const tag = `claude-${randomUUID().slice(0, 8)}`;
  const user = await api<{ sessionToken: string; user: { id: string; displayName?: string } }>(
    '/api/auth/register',
    {
      method: 'POST',
      body: {
        username: `u_${tag}`,
        password: 'smoke-claude-pass',
        displayName: 'Claude Smoke',
      },
    },
  );

  const room = await api<{ room: { id: string; name: string } }>('/api/rooms', {
    method: 'POST',
    token: user.sessionToken,
    body: { name: `Claude Code ${tag}` },
  });

  const created = await api<{
    bot: { id: string; displayName?: string };
    token: string;
  }>('/api/bots', {
    method: 'POST',
    token: user.sessionToken,
    body: { name: `ClaudeSmoke_${tag}`, capabilities: ['claude-code', 'cli'] },
  });

  await api(`/api/rooms/${room.room.id}/bots`, {
    method: 'POST',
    token: user.sessionToken,
    body: { botId: created.bot.id },
  });

  const userWs = await connectUserWs(user.sessionToken);
  userWs.send(
    JSON.stringify(
      envelope(MessageTypes.RoomJoin, { roomId: room.room.id, historyLimit: 20 }, {
        roomId: room.room.id,
      }),
    ),
  );
  await waitForType<RoomJoinedPayload>(
    userWs,
    MessageTypes.RoomJoined,
    (m) => m.payload.roomId === room.room.id,
  );

  const streamStatuses: EventNewPayload[] = [];
  const thinkingStreams: EventNewPayload[] = [];
  userWs.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString('utf8')) as Envelope<string, EventNewPayload>;
      if (
        msg.type !== MessageTypes.EventNew ||
        msg.payload.actor.id !== created.bot.id ||
        msg.payload.data?.stream !== true
      ) {
        return;
      }
      if (msg.payload.kind === 'status') {
        streamStatuses.push(msg.payload);
      }
      if (
        msg.payload.kind === 'thinking' &&
        (msg.payload.data?.stream_channel === 'thinking' ||
          typeof msg.payload.data?.thinking === 'string')
      ) {
        thinkingStreams.push(msg.payload);
      }
    } catch {
      // ignore
    }
  });

  const runner = createClaudeRunner();
  const bot = new ChataoBot({
    wsUrl: `${WS_BASE}/ws`,
    httpUrl: BASE,
    botToken: created.token,
    botName: created.bot.displayName ?? `ClaudeSmoke_${tag}`,
    botDescription: 'smoke claude-code-bot',
    capabilities: ['claude-code', 'cli'],
  });

  const runtimeSessions = new Map<string, string>();

  bot.on('messageNew', async (_env, payload: MessageNewPayload) => {
    const botId = bot.getBotId();
    if (!botId) return;
    const { message, collaborationDepth } = payload;
    const decision = shouldAutoAct({
      botId,
      sender: message.sender,
      text: message.text,
      ...(message.mentions ? { mentions: message.mentions } : {}),
      ...(collaborationDepth !== undefined ? { collaborationDepth } : {}),
    });
    if (!decision.act) return;

    const taskId = message.correlationId ?? message.id;
    let prior = runtimeSessions.get(message.roomId);
    if (!prior) {
      try {
        const session = await getBotSession(BASE, created.token, message.roomId);
        prior = session?.runtimeSessionId;
        if (prior) runtimeSessions.set(message.roomId, prior);
      } catch {
        // ignore
      }
    }

    bot.publishEvent({
      roomId: message.roomId,
      kind: 'thinking',
      summary: 'Smoke Claude…',
      taskId,
      correlationId: taskId,
      data: { stream: runner.stream, mode: runner.mode },
    });

    let finalText = '';
    let thinkingText = '';
    let sessionId = prior;
    for await (const chunk of runner.run({
      prompt: message.text,
      ...(prior ? { resumeSessionId: prior } : {}),
    })) {
      if (chunk.sessionId) sessionId = chunk.sessionId;
      finalText = chunk.text;
      thinkingText = chunk.thinking;
      if (chunk.done) break;
      if (!runner.stream || !chunk.channel || !chunk.delta) continue;
      if (chunk.channel === 'thinking') {
        bot.publishEvent({
          roomId: message.roomId,
          kind: 'thinking',
          summary:
            thinkingText.length > 160 ? `…${thinkingText.slice(-160)}` : thinkingText,
          taskId,
          correlationId: taskId,
          data: {
            stream: true,
            stream_channel: 'thinking',
            stream_delta: chunk.delta,
            thinking: thinkingText,
            text: thinkingText,
            mode: runner.mode,
          },
        });
        continue;
      }
      bot.publishEvent({
        roomId: message.roomId,
        kind: 'status',
        summary: finalText.length > 160 ? `…${finalText.slice(-160)}` : finalText,
        taskId,
        correlationId: taskId,
        data: {
          stream: true,
          stream_channel: 'text',
          stream_delta: chunk.delta,
          text: finalText,
          ...(thinkingText ? { thinking: thinkingText } : {}),
          mode: runner.mode,
        },
      });
    }

    await bot.sendMessageAndWait({
      roomId: message.roomId,
      text: finalText.trim() || 'empty',
      replyToMessageId: message.id,
      correlationId: taskId,
    });

    if (sessionId) runtimeSessions.set(message.roomId, sessionId);
    try {
      await upsertBotSession(BASE, created.token, message.roomId, {
        lastSeenMessageId: message.id,
        ...(sessionId ? { runtimeSessionId: sessionId } : {}),
      });
    } catch {
      // ignore
    }

    try {
      bot.publishEvent({
        roomId: message.roomId,
        kind: 'completed',
        summary: 'Smoke done',
        taskId,
        correlationId: taskId,
        data: sessionId ? { runtimeSessionId: sessionId } : {},
      });
    } catch {
      // Socket may already be closing in smoke teardown.
    }
  });

  bot.start();
  await bot.waitUntilConnected();
  await delay(400);

  const rooms = bot.getDesiredRooms();
  if (!rooms.includes(room.room.id)) {
    throw new Error(`Expected auto-join of ${room.room.id}, got ${rooms.join(',')}`);
  }

  const botLabel = created.bot.displayName ?? 'ClaudeSmoke';
  const mentionText = `Hey @${botLabel}, please reply briefly (${tag})`;
  const at = mentionText.indexOf(`@${botLabel}`);

  const replyWait = waitForType<MessageNewPayload>(
    userWs,
    MessageTypes.MessageNew,
    (m) =>
      m.payload.message.sender.id === created.bot.id &&
      m.payload.message.text.includes(tag),
    wantLive ? 180_000 : 25_000,
  );
  const completedWait = waitForType<EventNewPayload>(
    userWs,
    MessageTypes.EventNew,
    (m) =>
      m.payload.actor.id === created.bot.id && m.payload.kind === 'completed',
    wantLive ? 180_000 : 25_000,
  );

  userWs.send(
    JSON.stringify(
      envelope(
        MessageTypes.MessageSend,
        {
          roomId: room.room.id,
          text: mentionText,
          clientMessageId: randomUUID(),
          mentions: [
            {
              id: created.bot.id,
              kind: 'bot' as const,
              displayName: botLabel,
              range: { start: at, end: at + botLabel.length + 1 },
            },
          ],
        },
        { roomId: room.room.id },
      ),
    ),
  );

  const [reply] = await Promise.all([replyWait, completedWait]);
  if (runner.stream && !streamStatuses.length) {
    throw new Error('Expected at least one streaming status event.publish / event.new');
  }
  if (runner.stream && !thinkingStreams.length) {
    throw new Error(
      'Expected at least one streaming thinking event.publish / event.new with thinking content',
    );
  }
  // Thinking must stay on the Runtime Event stream — never in durable reply text.
  const durable = reply.payload.message.text;
  for (const ev of thinkingStreams) {
    const body =
      typeof ev.data?.thinking === 'string'
        ? ev.data.thinking
        : typeof ev.data?.text === 'string'
          ? ev.data.text
          : '';
    if (body.length >= 24 && durable.includes(body.slice(0, 24))) {
      throw new Error('Thinking stream content leaked into durable chat message');
    }
  }

  const session = await getBotSession(BASE, created.token, room.room.id);
  if (!session?.runtimeSessionId) {
    throw new Error('Expected BotSession.runtimeSessionId after Claude turn');
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        mode: runner.mode,
        stream: runner.stream,
        streamStatusEvents: streamStatuses.length,
        thinkingStreamEvents: thinkingStreams.length,
        runtimeSessionId: session.runtimeSessionId,
        replyPreview: reply.payload.message.text.slice(0, 120),
        autoJoinedRoom: room.room.id,
      },
      null,
      2,
    ),
  );

  await delay(100);
  bot.stop();
  userWs.close();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
