/**
 * Cursor Agent bot smoke.
 *
 * If `agent` / `cursor-agent` (or CURSOR_AGENT_BIN) is missing: exit 0 with SKIP.
 * If present and Chatao server is up: mention → stream events → message.send,
 * and prove BotSession.runtimeSessionId resume across a second turn.
 *
 * Usage:
 *   npm run smoke -w @chatao/cursor-agent-bot-example
 *   npm run smoke:cursor-agent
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
  createCursorChat,
  isCursorCliAvailable,
  loadCursorCliConfig,
  resolveCursorBin,
  runCursorAgent,
} from '../src/cli.js';
import { SerialQueue } from '../src/queue.js';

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
  timeoutMs = 180_000,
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
  const bin = resolveCursorBin();
  if (!isCursorCliAvailable(bin)) {
    console.log(
      `SMOKE SKIP — Cursor CLI not available (bin=${bin}). Example scaffolded at examples/cursor-agent-bot; set CURSOR_AGENT_BIN or install agent/cursor-agent to enable live proof.`,
    );
    return;
  }

  if (!(await serverReachable())) {
    console.log(
      'SMOKE SKIP — Cursor CLI present, but Chatao server not reachable at',
      BASE,
      '— start with `npm run dev:server` then re-run smoke:cursor-agent',
    );
    return;
  }

  const cli = loadCursorCliConfig();
  const queue = new SerialQueue();
  const tag = `cursor-${randomUUID().slice(0, 8)}`;

  const user = await api<{ sessionToken: string; user: { id: string } }>('/api/auth/register', {
    method: 'POST',
    body: {
      username: `u_${tag}`,
      password: 'smoke-cursor-pass',
      displayName: 'Cursor Smoke',
    },
  });

  const room = await api<{ room: { id: string; name: string } }>('/api/rooms', {
    method: 'POST',
    token: user.sessionToken,
    body: { name: `Cursor Agent ${tag}` },
  });

  const created = await api<{
    bot: { id: string; displayName?: string };
    token: string;
  }>('/api/bots', {
    method: 'POST',
    token: user.sessionToken,
    body: { name: `CursorSmoke_${tag}`, capabilities: ['cursor', 'agent'] },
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
    10_000,
  );

  const streamStatuses: EventNewPayload[] = [];
  userWs.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString('utf8')) as Envelope<string, EventNewPayload>;
      if (
        msg.type === MessageTypes.EventNew &&
        msg.payload.actor.id === created.bot.id &&
        msg.payload.kind === 'status' &&
        msg.payload.data?.stream === true
      ) {
        streamStatuses.push(msg.payload);
      }
    } catch {
      // ignore
    }
  });

  const bot = new ChataoBot({
    wsUrl: `${WS_BASE}/ws`,
    httpUrl: BASE,
    botToken: created.token,
    botName: created.bot.displayName ?? `CursorSmoke_${tag}`,
    botDescription: 'smoke cursor-agent-bot',
    capabilities: ['cursor', 'agent'],
  });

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

    await queue.run(cli.workdir, async () => {
      const prior = await getBotSession(BASE, created.token, message.roomId);
      let chatId = prior?.runtimeSessionId;
      if (!chatId) {
        chatId = createCursorChat(cli);
        await upsertBotSession(BASE, created.token, message.roomId, {
          runtimeSessionId: chatId,
        });
      }

      bot.publishEvent({
        roomId: message.roomId,
        kind: 'thinking',
        summary: 'Smoke Cursor…',
        taskId,
        correlationId: taskId,
        data: { stream: true, runtimeSessionId: chatId },
      });

      let finalText = '';
      const result = await runCursorAgent({
        cfg: cli,
        prompt: [
          'You are a Chatao smoke bot. Reply with one short sentence and include any token the user asked for.',
          message.text,
        ].join('\n'),
        chatId,
        onPartial: (ev) => {
          finalText = ev.text;
          if (ev.done) return;
          bot.publishEvent({
            roomId: message.roomId,
            kind: 'status',
            summary: finalText.length > 160 ? `…${finalText.slice(-160)}` : finalText || '…',
            taskId,
            correlationId: taskId,
            data: { stream: true, text: finalText, runtimeSessionId: chatId },
          });
        },
      });

      if (result.chatId) chatId = result.chatId;
      finalText = result.text || finalText;

      await bot.sendMessageAndWait({
        roomId: message.roomId,
        text: finalText.trim() || 'empty',
        replyToMessageId: message.id,
        correlationId: taskId,
      });

      await upsertBotSession(BASE, created.token, message.roomId, {
        runtimeSessionId: chatId,
        lastSeenMessageId: message.id,
      });

      try {
        bot.publishEvent({
          roomId: message.roomId,
          kind: 'completed',
          summary: 'Smoke done',
          taskId,
          correlationId: taskId,
          data: { runtimeSessionId: chatId },
        });
      } catch {
        // teardown
      }
    });
  });

  bot.start();
  await bot.waitUntilConnected();
  await delay(400);

  const rooms = bot.getDesiredRooms();
  if (!rooms.includes(room.room.id)) {
    throw new Error(`Expected auto-join of ${room.room.id}, got ${rooms.join(',')}`);
  }

  const botLabel = created.bot.displayName ?? 'CursorSmoke';
  const mention1 = `Hey @${botLabel}, say hello and include the token ${tag}-a`;
  const at1 = mention1.indexOf(`@${botLabel}`);

  const reply1Wait = waitForType<MessageNewPayload>(
    userWs,
    MessageTypes.MessageNew,
    (m) => m.payload.message.sender.id === created.bot.id,
  );

  userWs.send(
    JSON.stringify(
      envelope(
        MessageTypes.MessageSend,
        {
          roomId: room.room.id,
          text: mention1,
          clientMessageId: randomUUID(),
          mentions: [
            {
              id: created.bot.id,
              kind: 'bot' as const,
              displayName: botLabel,
              range: { start: at1, end: at1 + botLabel.length + 1 },
            },
          ],
        },
        { roomId: room.room.id },
      ),
    ),
  );

  const reply1 = await reply1Wait;
  await delay(500);
  const session1 = await getBotSession(BASE, created.token, room.room.id);
  if (!session1?.runtimeSessionId) {
    throw new Error(
      `Expected BotSession.runtimeSessionId after Cursor turn, got ${JSON.stringify(session1)}`,
    );
  }
  const runtimeSessionId = session1.runtimeSessionId;

  const mention2 = `Hey @${botLabel}, continue and include the token ${tag}-b`;
  const at2 = mention2.indexOf(`@${botLabel}`);
  const reply2Wait = waitForType<MessageNewPayload>(
    userWs,
    MessageTypes.MessageNew,
    (m) =>
      m.payload.message.sender.id === created.bot.id &&
      m.payload.message.id !== reply1.payload.message.id,
  );

  userWs.send(
    JSON.stringify(
      envelope(
        MessageTypes.MessageSend,
        {
          roomId: room.room.id,
          text: mention2,
          clientMessageId: randomUUID(),
          mentions: [
            {
              id: created.bot.id,
              kind: 'bot' as const,
              displayName: botLabel,
              range: { start: at2, end: at2 + botLabel.length + 1 },
            },
          ],
        },
        { roomId: room.room.id },
      ),
    ),
  );

  const reply2 = await reply2Wait;
  await delay(500);
  const session2 = await getBotSession(BASE, created.token, room.room.id);
  if (session2?.runtimeSessionId !== runtimeSessionId) {
    throw new Error(
      `Expected runtimeSessionId to resume ${runtimeSessionId}, got ${session2?.runtimeSessionId}`,
    );
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        bin: cli.bin,
        workdir: cli.workdir,
        streamStatusEvents: streamStatuses.length,
        runtimeSessionId,
        reply1Preview: reply1.payload.message.text.slice(0, 120),
        reply2Preview: reply2.payload.message.text.slice(0, 120),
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
