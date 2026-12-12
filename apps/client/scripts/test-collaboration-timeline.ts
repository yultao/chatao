/**
 * Run: npx tsx apps/client/scripts/test-collaboration-timeline.ts
 */
import assert from 'node:assert/strict';
import type { ActorRef, RoomMessage } from '@chatao/protocol';
import { buildCollaborationTimeline } from '../src/chat/collaborationTimeline.ts';

const human: ActorRef = { id: 'user_1', kind: 'user', displayName: 'Ada' };
const botA: ActorRef = { id: 'bot_a', kind: 'bot', displayName: 'Relay' };
const botB: ActorRef = { id: 'bot_b', kind: 'bot', displayName: 'Echo' };

function msg(
  partial: Partial<RoomMessage> &
    Pick<RoomMessage, 'id' | 'sender' | 'text' | 'createdAt'>,
): RoomMessage {
  return {
    roomId: 'room_1',
    ...partial,
  };
}

const t0 = Date.parse('2026-03-01T10:00:00.000Z');
const t1 = Date.parse('2026-03-01T10:00:02.000Z');
const t2 = Date.parse('2026-03-01T10:00:05.000Z');
const t3 = Date.parse('2026-03-01T10:00:08.000Z');

const humanAsk = msg({
  id: 'm_root',
  sender: human,
  text: '@Relay please ask Echo',
  createdAt: new Date(t0).toISOString(),
  mentions: [{ id: 'bot_a', kind: 'bot', displayName: 'Relay' }],
  correlationId: 'corr_1',
});

const relayAsk = msg({
  id: 'm_relay',
  sender: botA,
  text: '@Echo ping',
  createdAt: new Date(t1).toISOString(),
  mentions: [{ id: 'bot_b', kind: 'bot', displayName: 'Echo' }],
  correlationId: 'corr_1',
  replyToMessageId: 'm_root',
});

const echoReply = msg({
  id: 'm_echo',
  sender: botB,
  text: '@Relay pong',
  createdAt: new Date(t2).toISOString(),
  mentions: [{ id: 'bot_a', kind: 'bot', displayName: 'Relay' }],
  correlationId: 'corr_1',
});

const relayContinue = msg({
  id: 'm_relay2',
  sender: botA,
  text: 'done',
  createdAt: new Date(t3).toISOString(),
  correlationId: 'corr_1',
});

const timeline = buildCollaborationTimeline(
  [humanAsk, relayAsk, echoReply, relayContinue],
  { nowMs: t3 + 1000 },
);

assert.equal(timeline.spans.length, 4, 'root + 3 replies');

const byId = Object.fromEntries(timeline.spans.map((s) => [s.id, s]));
assert.equal(byId.m_root?.kind, 'root');
assert.equal(byId.m_root?.parentId, null);
assert.equal(byId.m_root?.startMs, t0);
assert.equal(byId.m_root?.endMs, t0);

assert.equal(byId.m_relay?.kind, 'reply');
assert.equal(byId.m_relay?.parentId, 'm_root');
assert.equal(byId.m_relay?.depth, 1);
assert.equal(byId.m_relay?.startMs, t0);
assert.equal(byId.m_relay?.endMs, t1);

assert.equal(byId.m_echo?.kind, 'reply');
assert.equal(byId.m_echo?.parentId, 'm_relay');
assert.equal(byId.m_echo?.depth, 2);
assert.equal(byId.m_echo?.startMs, t1);
assert.equal(byId.m_echo?.endMs, t2);

assert.equal(byId.m_relay2?.kind, 'reply');
assert.equal(byId.m_relay2?.parentId, 'm_echo');
assert.equal(byId.m_relay2?.depth, 3);
assert.equal(byId.m_relay2?.startMs, t2);
assert.equal(byId.m_relay2?.endMs, t3);

// Pending wake: mention with no reply yet.
const pendingRoot = msg({
  id: 'm_pend',
  sender: human,
  text: '@Relay are you there',
  createdAt: new Date(t0).toISOString(),
  mentions: [{ id: 'bot_a', kind: 'bot', displayName: 'Relay' }],
});
const pending = buildCollaborationTimeline([pendingRoot], { nowMs: t0 + 5000 });
assert.equal(pending.spans.length, 2);
const pendingSpan = pending.spans.find((s) => s.kind === 'pending');
assert.ok(pendingSpan);
assert.equal(pendingSpan?.parentId, 'm_pend');
assert.equal(pendingSpan?.actor.id, 'bot_a');
assert.equal(pendingSpan?.startMs, t0);
assert.equal(pendingSpan?.endMs, t0 + 5000);

// Bare @Name without structured mentions[] does not create a chain.
const bare = buildCollaborationTimeline([
  msg({
    id: 'm_bare',
    sender: human,
    text: '@Relay hello',
    createdAt: new Date(t0).toISOString(),
  }),
]);
assert.equal(bare.spans.length, 0);

// Parallel mentions from one human root.
const parallel = buildCollaborationTimeline([
  msg({
    id: 'm_both',
    sender: human,
    text: '@Relay @Echo go',
    createdAt: new Date(t0).toISOString(),
    mentions: [
      { id: 'bot_a', kind: 'bot', displayName: 'Relay' },
      { id: 'bot_b', kind: 'bot', displayName: 'Echo' },
    ],
    correlationId: 'corr_p',
  }),
  msg({
    id: 'm_a',
    sender: botA,
    text: 'A ready',
    createdAt: new Date(t1).toISOString(),
    correlationId: 'corr_p',
  }),
  msg({
    id: 'm_b',
    sender: botB,
    text: 'B ready',
    createdAt: new Date(t2).toISOString(),
    correlationId: 'corr_p',
  }),
]);
assert.equal(parallel.spans.length, 3);
assert.equal(parallel.spans.find((s) => s.id === 'm_a')?.parentId, 'm_both');
assert.equal(parallel.spans.find((s) => s.id === 'm_b')?.parentId, 'm_both');
assert.equal(parallel.spans.find((s) => s.id === 'm_a')?.depth, 1);
assert.equal(parallel.spans.find((s) => s.id === 'm_b')?.depth, 1);

console.log('OK — collaboration timeline spans');
