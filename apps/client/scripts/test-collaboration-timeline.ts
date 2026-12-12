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

// One row per actor — not one row per reply.
assert.equal(timeline.rows.length, 3, 'human + Relay + Echo');
const byActor = Object.fromEntries(
  timeline.rows.map((r) => [r.actorId, r]),
);
assert.ok(byActor.user_1);
assert.ok(byActor.bot_a);
assert.ok(byActor.bot_b);

// Human root marker only.
assert.equal(byActor.user_1.segments.length, 1);
assert.equal(byActor.user_1.segments[0]?.kind, 'root');
assert.equal(byActor.user_1.segments[0]?.id, 'm_root');
assert.equal(byActor.user_1.segments[0]?.startMs, t0);

// Relay: wake→@Echo handoff, then Echo→Relay wake→done. Exactly one row, two segments.
assert.equal(byActor.bot_a.segments.length, 2, 'Relay has two active segments');
const relaySeg1 = byActor.bot_a.segments[0]!;
const relaySeg2 = byActor.bot_a.segments[1]!;
assert.equal(relaySeg1.kind, 'active');
assert.equal(relaySeg1.startMs, t0);
assert.equal(relaySeg1.endMs, t1);
assert.equal(relaySeg1.messageId, 'm_relay');
assert.equal(relaySeg2.kind, 'active');
assert.equal(relaySeg2.startMs, t2);
assert.equal(relaySeg2.endMs, t3);
assert.equal(relaySeg2.messageId, 'm_relay2');

// Echo: one segment from Relay handoff → Echo @Relay.
assert.equal(byActor.bot_b.segments.length, 1);
assert.equal(byActor.bot_b.segments[0]?.startMs, t1);
assert.equal(byActor.bot_b.segments[0]?.endMs, t2);
assert.equal(byActor.bot_b.segments[0]?.messageId, 'm_echo');

// Edges: caller → callee at each @ handoff.
const edgePairs = timeline.edges.map((e) => `${e.fromActorId}->${e.toActorId}`);
assert.ok(edgePairs.includes('user_1->bot_a'), 'human @ Relay');
assert.ok(edgePairs.includes('bot_a->bot_b'), 'Relay @ Echo');
assert.ok(edgePairs.includes('bot_b->bot_a'), 'Echo @ Relay');

// Pending wake: mention with no reply yet — still one row for the bot.
const pendingRoot = msg({
  id: 'm_pend',
  sender: human,
  text: '@Relay are you there',
  createdAt: new Date(t0).toISOString(),
  mentions: [{ id: 'bot_a', kind: 'bot', displayName: 'Relay' }],
});
const pending = buildCollaborationTimeline([pendingRoot], { nowMs: t0 + 5000 });
assert.equal(pending.rows.length, 2);
const pendingRelay = pending.rows.find((r) => r.actorId === 'bot_a');
assert.ok(pendingRelay);
assert.equal(pendingRelay?.segments.length, 1);
assert.equal(pendingRelay?.segments[0]?.kind, 'pending');
assert.equal(pendingRelay?.segments[0]?.startMs, t0);
assert.equal(pendingRelay?.segments[0]?.endMs, t0 + 5000);
assert.ok(
  pending.edges.some((e) => e.fromActorId === 'user_1' && e.toActorId === 'bot_a'),
);

// Bare @Name without structured mentions[] does not create a chain.
const bare = buildCollaborationTimeline([
  msg({
    id: 'm_bare',
    sender: human,
    text: '@Relay hello',
    createdAt: new Date(t0).toISOString(),
  }),
]);
assert.equal(bare.rows.length, 0);
assert.equal(bare.edges.length, 0);

// Parallel mentions from one human root — two bot rows, no duplicate human rows.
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
assert.equal(parallel.rows.length, 3);
assert.equal(parallel.rows.filter((r) => r.actorId === 'bot_a').length, 1);
assert.equal(parallel.rows.filter((r) => r.actorId === 'bot_b').length, 1);
assert.equal(parallel.rows.find((r) => r.actorId === 'bot_a')?.segments[0]?.startMs, t0);
assert.equal(parallel.rows.find((r) => r.actorId === 'bot_a')?.segments[0]?.endMs, t1);
assert.equal(parallel.rows.find((r) => r.actorId === 'bot_b')?.segments[0]?.startMs, t0);
assert.equal(parallel.rows.find((r) => r.actorId === 'bot_b')?.segments[0]?.endMs, t2);
assert.ok(parallel.edges.some((e) => e.fromActorId === 'user_1' && e.toActorId === 'bot_a'));
assert.ok(parallel.edges.some((e) => e.fromActorId === 'user_1' && e.toActorId === 'bot_b'));

console.log('OK — collaboration timeline one-row-per-bot + handoff edges');
