/**
 * Run: npx tsx apps/client/scripts/test-collaboration-timeline.ts
 */
import assert from 'node:assert/strict';
import type { ActorRef, RoomMessage } from '@chatao/protocol';
import {
  buildCollaborationTimeline,
  edgeAnchorMs,
  handoffArrow,
  handoffArrowPath,
  listCollaborationWindows,
  timelineExportMarkdown,
  timelineForWindow,
} from '../src/chat/collaborationTimeline.ts';

const human: ActorRef = { id: 'user_1', kind: 'user', displayName: 'Ada' };
const botA: ActorRef = { id: 'bot_a', kind: 'bot', displayName: 'Relay' };
const botB: ActorRef = { id: 'bot_b', kind: 'bot', displayName: 'Echo' };

const lead: ActorRef = { id: 'bot_lead', kind: 'bot', displayName: 'Lead' };
const scout: ActorRef = { id: 'bot_scout', kind: 'bot', displayName: 'Scout' };
const crafter: ActorRef = {
  id: 'bot_crafter',
  kind: 'bot',
  displayName: 'Crafter',
};
const critic: ActorRef = {
  id: 'bot_critic',
  kind: 'bot',
  displayName: 'Critic',
};

function msg(
  partial: Partial<RoomMessage> &
    Pick<RoomMessage, 'id' | 'sender' | 'text' | 'createdAt'>,
): RoomMessage {
  return {
    roomId: 'room_1',
    ...partial,
  };
}

function noOverlap(segments: { startMs: number; endMs: number }[]): void {
  const sorted = [...segments].sort(
    (a, b) => a.startMs - b.startMs || a.endMs - b.endMs,
  );
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const cur = sorted[i]!;
    assert.ok(
      cur.startMs >= prev.endMs,
      `overlapping segments: [${prev.startMs},${prev.endMs}] vs [${cur.startMs},${cur.endMs}]`,
    );
  }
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
const byActor = Object.fromEntries(timeline.rows.map((r) => [r.actorId, r]));
assert.ok(byActor.user_1);
assert.ok(byActor.bot_a);
assert.ok(byActor.bot_b);
assert.equal(timeline.rows.filter((r) => r.actorId === 'bot_a').length, 1);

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
noOverlap(byActor.bot_a.segments);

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
assert.equal(
  parallel.rows.find((r) => r.actorId === 'bot_a')?.segments[0]?.startMs,
  t0,
);
assert.equal(
  parallel.rows.find((r) => r.actorId === 'bot_a')?.segments[0]?.endMs,
  t1,
);
assert.equal(
  parallel.rows.find((r) => r.actorId === 'bot_b')?.segments[0]?.startMs,
  t0,
);
assert.equal(
  parallel.rows.find((r) => r.actorId === 'bot_b')?.segments[0]?.endMs,
  t2,
);
assert.ok(
  parallel.edges.some((e) => e.fromActorId === 'user_1' && e.toActorId === 'bot_a'),
);
assert.ok(
  parallel.edges.some((e) => e.fromActorId === 'user_1' && e.toActorId === 'bot_b'),
);

// ---------------------------------------------------------------------------
// Hub-style: human → Lead → specialists (fan-out) → Lead synthesis
// ---------------------------------------------------------------------------
const h0 = Date.parse('2026-03-02T12:00:00.000Z');
const h1 = h0 + 1500; // Lead fans out
const h2 = h0 + 4000; // Scout returns
const h3 = h0 + 5200; // Crafter returns
const h4 = h0 + 6100; // Critic returns
const h5 = h0 + 9000; // Lead synthesis

const hubHuman = msg({
  id: 'hub_root',
  sender: human,
  text: '@Lead plan a launch checklist',
  createdAt: new Date(h0).toISOString(),
  mentions: [{ id: 'bot_lead', kind: 'bot', displayName: 'Lead' }],
  correlationId: 'hub_1',
});

const hubLeadFanout = msg({
  id: 'hub_lead_fan',
  sender: lead,
  text: '@Scout facts @Crafter draft @Critic risks',
  createdAt: new Date(h1).toISOString(),
  mentions: [
    { id: 'bot_scout', kind: 'bot', displayName: 'Scout' },
    { id: 'bot_crafter', kind: 'bot', displayName: 'Crafter' },
    { id: 'bot_critic', kind: 'bot', displayName: 'Critic' },
  ],
  correlationId: 'hub_1',
  replyToMessageId: 'hub_root',
});

const hubScout = msg({
  id: 'hub_scout',
  sender: scout,
  text: '@Lead findings: three constraints',
  createdAt: new Date(h2).toISOString(),
  mentions: [{ id: 'bot_lead', kind: 'bot', displayName: 'Lead' }],
  correlationId: 'hub_1',
});

const hubCrafter = msg({
  id: 'hub_crafter',
  sender: crafter,
  text: '@Lead draft checklist v1',
  createdAt: new Date(h3).toISOString(),
  mentions: [{ id: 'bot_lead', kind: 'bot', displayName: 'Lead' }],
  correlationId: 'hub_1',
});

const hubCritic = msg({
  id: 'hub_critic',
  sender: critic,
  text: '@Lead risks: missing rollback',
  createdAt: new Date(h4).toISOString(),
  mentions: [{ id: 'bot_lead', kind: 'bot', displayName: 'Lead' }],
  correlationId: 'hub_1',
});

const hubLeadDone = msg({
  id: 'hub_lead_done',
  sender: lead,
  text: 'Launch checklist: …',
  createdAt: new Date(h5).toISOString(),
  correlationId: 'hub_1',
});

const hub = buildCollaborationTimeline(
  [hubHuman, hubLeadFanout, hubScout, hubCrafter, hubCritic, hubLeadDone],
  { nowMs: h5 + 2000 },
);

const hubBy = Object.fromEntries(hub.rows.map((r) => [r.actorId, r]));

// Exactly one row each — no duplicate Lead/specialist rows.
assert.equal(hub.rows.length, 5, 'human + Lead + 3 specialists');
assert.equal(hub.rows.filter((r) => r.actorId === 'bot_lead').length, 1);
assert.equal(hub.rows.filter((r) => r.actorId === 'bot_scout').length, 1);
assert.equal(hub.rows.filter((r) => r.actorId === 'bot_crafter').length, 1);
assert.equal(hub.rows.filter((r) => r.actorId === 'bot_critic').length, 1);

// Lead: wake→fan-out, return span until synthesis, then the two extra
// specialist @s are queued turns with their own pending bars (unmerged).
assert.equal(hubBy.bot_lead.segments.length, 4, 'Lead: fan-out + return + 2 queued');
const leadFan = hubBy.bot_lead.segments[0]!;
const leadReturn = hubBy.bot_lead.segments[1]!;
assert.equal(leadFan.startMs, h0);
assert.equal(leadFan.endMs, h1);
assert.equal(leadFan.messageId, 'hub_lead_fan');
assert.equal(leadReturn.startMs, h2, 'Lead return starts at first specialist @');
assert.equal(leadReturn.endMs, h5);
assert.equal(leadReturn.messageId, 'hub_lead_done');
noOverlap(hubBy.bot_lead.segments);

// Specialists: one segment each, wake at fan-out → @Lead.
for (const [id, end, mid] of [
  ['bot_scout', h2, 'hub_scout'],
  ['bot_crafter', h3, 'hub_crafter'],
  ['bot_critic', h4, 'hub_critic'],
] as const) {
  const row = hubBy[id]!;
  assert.equal(row.segments.length, 1, `${id} one segment`);
  assert.equal(row.segments[0]?.startMs, h1);
  assert.equal(row.segments[0]?.endMs, end);
  assert.equal(row.segments[0]?.messageId, mid);
}

// Edges: human→Lead, Lead→each specialist, each specialist→Lead.
const hubEdges = hub.edges.map((e) => `${e.fromActorId}->${e.toActorId}`);
assert.ok(hubEdges.includes('user_1->bot_lead'));
assert.ok(hubEdges.includes('bot_lead->bot_scout'));
assert.ok(hubEdges.includes('bot_lead->bot_crafter'));
assert.ok(hubEdges.includes('bot_lead->bot_critic'));
assert.ok(hubEdges.includes('bot_scout->bot_lead'));
assert.ok(hubEdges.includes('bot_crafter->bot_lead'));
assert.ok(hubEdges.includes('bot_critic->bot_lead'));
assert.equal(
  hub.edges.filter((e) => e.fromActorId === 'bot_lead' && e.toActorId.startsWith('bot_')).length,
  3,
  'Lead fans out to three specialists',
);

// No specialist↔specialist edges in hub fixture.
assert.ok(
  !hub.edges.some(
    (e) =>
      e.fromActorId !== 'bot_lead' &&
      e.fromActorId.startsWith('bot_') &&
      e.toActorId !== 'bot_lead' &&
      e.toActorId.startsWith('bot_'),
  ),
);

// ---------------------------------------------------------------------------
// Human-message windows: idle gaps are separate segments, not one long axis.
// ---------------------------------------------------------------------------
const gapHuman = msg({
  id: 'gap_h1',
  sender: human,
  text: '@Relay first burst',
  createdAt: new Date(t0).toISOString(),
  mentions: [{ id: 'bot_a', kind: 'bot', displayName: 'Relay' }],
});
const gapRelay = msg({
  id: 'gap_relay',
  sender: botA,
  text: 'first done',
  createdAt: new Date(t0 + 2000).toISOString(),
});
const gapHour = t0 + 60 * 60 * 1000;
const gapHuman2 = msg({
  id: 'gap_h2',
  sender: human,
  text: '@Echo second burst',
  createdAt: new Date(gapHour).toISOString(),
  mentions: [{ id: 'bot_b', kind: 'bot', displayName: 'Echo' }],
});
const gapEcho = msg({
  id: 'gap_echo',
  sender: botB,
  text: 'second done',
  createdAt: new Date(gapHour + 3000).toISOString(),
});
const leadingBot = msg({
  id: 'gap_lead_in',
  sender: botA,
  text: 'before any human',
  createdAt: new Date(t0 - 5000).toISOString(),
});

const gapMessages = [leadingBot, gapHuman, gapRelay, gapHuman2, gapEcho];
const windows = listCollaborationWindows(gapMessages);
assert.equal(windows.length, 2, 'one window per human message');
assert.deepEqual(
  windows.map((w) => w.id),
  ['gap_h1', 'gap_h2'],
);
assert.deepEqual(
  windows[0]!.messages.map((m) => m.id),
  ['gap_h1', 'gap_relay'],
  'first window stops before the next human message',
);
assert.equal(windows[0]!.startMs, t0);
assert.equal(windows[0]!.endMs, t0 + 2000);
assert.equal(windows[0]!.senderName, 'Ada');
assert.ok(windows[0]!.label.includes('first burst'));
assert.deepEqual(
  windows[1]!.messages.map((m) => m.id),
  ['gap_h2', 'gap_echo'],
);
assert.equal(windows[1]!.endMs, gapHour + 3000, 'last window ends at the last message');

const firstAxis = timelineForWindow(windows[0]!);
const secondAxis = timelineForWindow(windows[1]!);
assert.ok(
  firstAxis.tMax - firstAxis.tMin < 10_000,
  `first segment axis stays on the burst, got ${firstAxis.tMax - firstAxis.tMin}ms`,
);
assert.ok(
  secondAxis.tMax - secondAxis.tMin < 10_000,
  `second segment axis stays on the burst, got ${secondAxis.tMax - secondAxis.tMin}ms`,
);
assert.ok(
  !firstAxis.rows.some((r) => r.actorId === 'bot_b'),
  'later burst is not on the first axis',
);
assert.ok(
  secondAxis.rows.some((r) => r.actorId === 'bot_b'),
  'second segment shows its own bot call',
);

// A whole-room axis still includes the idle hour; the dialog must not use it.
const wholeRoom = buildCollaborationTimeline(gapMessages, {
  nowMs: gapHour + 3000,
});
assert.ok(
  wholeRoom.tMax - wholeRoom.tMin > 30 * 60 * 1000,
  'unsplit axis still spans the idle gap',
);

// Open wake with no reply: the segment ends at the human message, not wall time.
const waitingHuman = msg({
  id: 'wait_h',
  sender: human,
  text: '@Relay still there?',
  createdAt: new Date(t0).toISOString(),
  mentions: [{ id: 'bot_a', kind: 'bot', displayName: 'Relay' }],
});
const waitingWindows = listCollaborationWindows([waitingHuman]);
assert.equal(waitingWindows.length, 1);
assert.equal(waitingWindows[0]!.endMs, t0);
const waitingAxis = timelineForWindow(waitingWindows[0]!);
assert.ok(
  waitingAxis.tMax - waitingAxis.tMin <= 1,
  'pending wake does not stretch the axis past the last message',
);
const waitingRelay = waitingAxis.rows.find((r) => r.actorId === 'bot_a');
assert.equal(waitingRelay?.segments[0]?.kind, 'pending');
assert.equal(waitingRelay?.segments[0]?.endMs, t0);

// Same timestamp: the next human message starts the next window.
const sameTimeBot = msg({
  id: 'same_b',
  sender: botA,
  text: 'lands with the next human',
  createdAt: new Date(t1).toISOString(),
});
const sameTimeHuman = msg({
  id: 'same_h',
  sender: human,
  text: 'next',
  createdAt: new Date(t1).toISOString(),
});
const sameWindows = listCollaborationWindows([
  msg({
    id: 'same_root',
    sender: human,
    text: 'first',
    createdAt: new Date(t0).toISOString(),
  }),
  sameTimeBot,
  sameTimeHuman,
]);
assert.equal(sameWindows.length, 2);
assert.deepEqual(
  sameWindows[0]!.messages.map((m) => m.id),
  ['same_root', 'same_b'],
  'bot message that sorts before the next human stays in the first window',
);
assert.deepEqual(
  sameWindows[1]!.messages.map((m) => m.id),
  ['same_h'],
);

assert.equal(listCollaborationWindows([leadingBot]).length, 0);

// Parent end → child start. Simultaneous handoff is a straight drop.
const barH = 14;
const straight = handoffArrowPath({
  fromEndX: 100,
  fromY: 40,
  toStartX: 100,
  toY: 80,
  barH,
});
assert.equal(straight, 'M 100 48.5 L 100 71.5');

const downAcross = handoffArrowPath({
  fromEndX: 80,
  fromY: 40,
  toStartX: 160,
  toY: 80,
  barH,
});
assert.equal(downAcross, 'M 80 48.5 L 80 80 L 160 80');

// Already-started child span: the long run stays off the bar (y = 72.5, not 80).
const gutter = handoffArrowPath({
  fromEndX: 180,
  fromY: 40,
  toStartX: 90,
  toY: 80,
  barH,
});
assert.equal(gutter, 'M 180 48.5 L 180 71.5 L 90 71.5 L 90 73');
assert.ok(!gutter.includes('L 180 80'), 'connector does not cross the child bar');

const upward = handoffArrowPath({
  fromEndX: 40,
  fromY: 80,
  toStartX: 120,
  toY: 30,
  barH,
});
assert.equal(upward, 'M 40 71.5 L 40 30 L 120 30');

// ---------------------------------------------------------------------------
// Always-policy room (Glass): human never @s; every always bot answers.
// No structured mentions anywhere — bots must still get rows + edges.
// ---------------------------------------------------------------------------
const botC: ActorRef = { id: 'bot_c', kind: 'bot', displayName: 'Grammar' };
const glassMessages = [
  msg({
    id: 'glass_h',
    sender: human,
    text: 'I has went to school yesterday.',
    createdAt: new Date(t0).toISOString(),
  }),
  msg({
    id: 'glass_a',
    sender: botA,
    text: 'Corrected: I went to school yesterday.',
    createdAt: new Date(t1).toISOString(),
  }),
  msg({
    id: 'glass_b',
    sender: botB,
    text: 'More natural: I went to school yesterday.',
    createdAt: new Date(t2).toISOString(),
  }),
  msg({
    id: 'glass_c',
    sender: botC,
    text: 'went = past tense of go.',
    createdAt: new Date(t3).toISOString(),
  }),
];
const glass = buildCollaborationTimeline(glassMessages, { nowMs: t3 + 1000 });
assert.equal(glass.rows.length, 4, 'human + 3 always bots');
const glassBy = Object.fromEntries(glass.rows.map((r) => [r.actorId, r]));
assert.equal(glassBy.user_1.segments[0]?.kind, 'root');
assert.equal(glassBy.user_1.segments[0]?.startMs, t0);
for (const [id, end, mid] of [
  ['bot_a', t1, 'glass_a'],
  ['bot_b', t2, 'glass_b'],
  ['bot_c', t3, 'glass_c'],
] as const) {
  const row = glassBy[id]!;
  assert.equal(row.segments.length, 1, `${id} one segment`);
  assert.equal(row.segments[0]?.startMs, t0, `${id} starts at human head`);
  assert.equal(row.segments[0]?.endMs, end);
  assert.equal(row.segments[0]?.messageId, mid);
  assert.equal(row.segments[0]?.wakeMessageId, 'glass_h');
  assert.equal(row.segments[0]?.depth, 1);
}
assert.equal(glass.edges.length, 3, 'one always edge per bot');
for (const e of glass.edges) {
  assert.equal(e.fromActorId, 'user_1');
  assert.equal(e.reason, 'always');
  assert.equal(e.atMs, t0);
  assert.equal(e.messageId, 'glass_h');
}
assert.deepEqual(
  glass.edges.map((e) => e.toActorId).sort(),
  ['bot_a', 'bot_b', 'bot_c'],
);

// Window view + export: mermaid graph and every message present.
const glassWindows = listCollaborationWindows(glassMessages);
assert.equal(glassWindows.length, 1);
assert.equal(timelineForWindow(glassWindows[0]!).rows.length, 4);
const glassMd = timelineExportMarkdown('Glass', glassWindows[0]!);
assert.ok(glassMd.includes('```mermaid'), 'export has graph');
assert.ok(glassMd.includes('-->|always|'), 'always edges labelled in graph');
for (const name of ['Ada', 'Relay', 'Echo', 'Grammar']) {
  assert.ok(glassMd.includes(`["${name}"]`), `graph node ${name}`);
}
for (const m of glassMessages) {
  assert.ok(glassMd.includes(m.text), `export includes ${m.id} verbatim`);
  assert.ok(glassMd.includes(m.id), `export anchors ${m.id}`);
}

// Same always bot replies twice in one window: two non-overlapping
// segments, still one always edge.
const twice = buildCollaborationTimeline([
  msg({
    id: 'tw_h',
    sender: human,
    text: 'check this',
    createdAt: new Date(t0).toISOString(),
  }),
  msg({
    id: 'tw_1',
    sender: botA,
    text: 'first pass',
    createdAt: new Date(t1).toISOString(),
  }),
  msg({
    id: 'tw_2',
    sender: botA,
    text: 'second thought',
    createdAt: new Date(t3).toISOString(),
  }),
]);
const twiceRow = twice.rows.find((r) => r.actorId === 'bot_a')!;
assert.equal(twiceRow.segments.length, 2);
assert.equal(twiceRow.segments[0]?.startMs, t0);
assert.equal(twiceRow.segments[0]?.endMs, t1);
assert.equal(twiceRow.segments[1]?.startMs, t1, 'follow-on starts at prior finish');
assert.equal(twiceRow.segments[1]?.endMs, t3);
noOverlap(twiceRow.segments);
assert.equal(
  twice.edges.filter((e) => e.reason === 'always').length,
  1,
  'one always edge per bot per window',
);

// Mixed: always reply that @-hands off, plus a mention-woken bot and an
// always bot side by side. Chains keep depth/edges; no duplicate edges.
const mixed = buildCollaborationTimeline([
  msg({
    id: 'mx_h',
    sender: human,
    text: '@Relay start; others chime in',
    createdAt: new Date(t0).toISOString(),
    mentions: [{ id: 'bot_a', kind: 'bot', displayName: 'Relay' }],
  }),
  msg({
    id: 'mx_c',
    sender: botC,
    text: '@Echo take the grammar part',
    createdAt: new Date(t1).toISOString(),
    mentions: [{ id: 'bot_b', kind: 'bot', displayName: 'Echo' }],
  }),
  msg({
    id: 'mx_b',
    sender: botB,
    text: 'grammar done',
    createdAt: new Date(t2).toISOString(),
  }),
  msg({
    id: 'mx_a',
    sender: botA,
    text: 'relay done',
    createdAt: new Date(t3).toISOString(),
  }),
]);
const mixedBy = Object.fromEntries(mixed.rows.map((r) => [r.actorId, r]));
assert.equal(mixed.rows.length, 4, 'human + Relay + Echo + Grammar');
// Grammar: always-woken by head, hands off to Echo at its message.
assert.equal(mixedBy.bot_c.segments[0]?.startMs, t0);
assert.equal(mixedBy.bot_c.segments[0]?.endMs, t1);
assert.equal(mixedBy.bot_c.segments[0]?.depth, 1);
// Echo: mention-woken by Grammar, depth 2.
assert.equal(mixedBy.bot_b.segments[0]?.startMs, t1);
assert.equal(mixedBy.bot_b.segments[0]?.endMs, t2);
assert.equal(mixedBy.bot_b.segments[0]?.depth, 2);
// Relay: mention-woken by human, no extra always edge.
assert.equal(mixedBy.bot_a.segments[0]?.startMs, t0);
assert.equal(mixedBy.bot_a.segments[0]?.endMs, t3);
const mixedEdges = mixed.edges.map(
  (e) => `${e.fromActorId}->${e.toActorId}:${e.reason}`,
);
assert.ok(mixedEdges.includes('user_1->bot_a:mention'));
assert.ok(mixedEdges.includes('user_1->bot_c:always'));
assert.ok(mixedEdges.includes('bot_c->bot_b:mention'));
assert.equal(mixed.edges.length, 3, 'no duplicate/spurious edges');

// Next human message = new window: always edge re-arms for the same bot.
const twoWindows = buildCollaborationTimeline([
  msg({
    id: 'w1_h',
    sender: human,
    text: 'first sentence',
    createdAt: new Date(t0).toISOString(),
  }),
  msg({
    id: 'w1_a',
    sender: botA,
    text: 'fixed one',
    createdAt: new Date(t1).toISOString(),
  }),
  msg({
    id: 'w2_h',
    sender: human,
    text: 'second sentence',
    createdAt: new Date(t2).toISOString(),
  }),
  msg({
    id: 'w2_a',
    sender: botA,
    text: 'fixed two',
    createdAt: new Date(t3).toISOString(),
  }),
]);
assert.equal(
  twoWindows.edges.filter((e) => e.reason === 'always').length,
  2,
  'one always edge per window',
);
const twoRow = twoWindows.rows.find((r) => r.actorId === 'bot_a')!;
assert.equal(twoRow.segments.length, 2);
assert.equal(twoRow.segments[1]?.startMs, t2, 'second segment starts at second head');
noOverlap(twoRow.segments);


// ---------------------------------------------------------------------------
// Salon parallel mentions: Moderator @s all seats at once; a seat then @s
// another seat that is already running. The second wake queues its own
// segment starting when the first reply posts — bars unmerged, edge
// targets the queued segment, arrow never backward.
// ---------------------------------------------------------------------------
const moderator: ActorRef = { id: 'bot_mod', kind: 'bot', displayName: 'Moderator' };
const advocate: ActorRef = { id: 'bot_adv', kind: 'bot', displayName: 'Advocate' };
const salonCritic: ActorRef = { id: 'bot_cri', kind: 'bot', displayName: 'Critic' };
const salon = buildCollaborationTimeline(
  [
    msg({
      id: 'salon_h',
      sender: human,
      text: 'AI and developer careers?',
      createdAt: new Date(t0).toISOString(),
    }),
    msg({
      id: 'salon_mod',
      sender: moderator,
      text: '@Advocate @Critic go',
      createdAt: new Date(t1).toISOString(),
      mentions: [
        { id: 'bot_adv', kind: 'bot', displayName: 'Advocate' },
        { id: 'bot_cri', kind: 'bot', displayName: 'Critic' },
      ],
    }),
    // Advocate finishes first and @s Critic, who has been running since t1.
    msg({
      id: 'salon_adv',
      sender: advocate,
      text: 'my case. @Critic your move',
      createdAt: new Date(t2).toISOString(),
      mentions: [{ id: 'bot_cri', kind: 'bot', displayName: 'Critic' }],
    }),
    msg({
      id: 'salon_cri',
      sender: salonCritic,
      text: 'rebuttal',
      createdAt: new Date(t3).toISOString(),
    }),
    // Queued turn (Advocate's @) runs next and posts its own reply.
    msg({
      id: 'salon_cri2',
      sender: salonCritic,
      text: 'and another thing',
      createdAt: new Date(t3 + 3000).toISOString(),
    }),
  ],
  { nowMs: t3 + 4000 },
);
const criticRow = salon.rows.find((r) => r.actorId === 'bot_cri')!;
assert.equal(criticRow.segments.length, 2, 'queued wake gets its own segment');
assert.equal(criticRow.segments[0]?.startMs, t1, 'first turn starts at Moderator @');
assert.equal(criticRow.segments[0]?.endMs, t3, 'first reply end time visible');
assert.equal(
  criticRow.segments[1]?.startMs,
  t3,
  'queued segment starts when first reply posts',
);
assert.equal(criticRow.segments[1]?.endMs, t3 + 3000);
assert.equal(criticRow.segments[0]?.wakeMs, t1, 'first turn woken by Moderator');
assert.equal(
  criticRow.segments[1]?.wakeMs,
  t2,
  'queued turn wakeMs is the @ time, before it starts running',
);
assert.ok(
  criticRow.segments[1]!.wakeMs < criticRow.segments[1]!.startMs,
  'waiting span wakeMs..startMs is non-empty for a queued turn',
);
assert.equal(criticRow.segments[1]?.messageId, 'salon_cri2');
noOverlap(criticRow.segments);
const advToCritic = salon.edges.find(
  (e) => e.fromActorId === 'bot_adv' && e.toActorId === 'bot_cri',
)!;
assert.equal(advToCritic.atMs, t2);
const advRow = salon.rows.find((r) => r.actorId === 'bot_adv')!;
assert.equal(
  advToCritic.toSegmentId,
  criticRow.segments[1]?.id,
  'edge targets the queued segment the @ caused',
);
const anchor = edgeAnchorMs(
  advToCritic,
  advRow.segments[0]!,
  criticRow.segments[1]!,
);
assert.equal(anchor.fromMs, t2, 'arrow leaves Advocate at mention time');
assert.equal(
  anchor.toMs,
  t2,
  'arrow lands at the @ time, where the waiting portion begins',
);
assert.ok(anchor.toMs >= anchor.fromMs, 'arrow never runs backward in time');
// Every edge in the Salon timeline anchors forward.
for (const edge of salon.edges) {
  const fromSeg = salon.rows
    .find((r) => r.actorId === edge.fromActorId)!
    .segments.find((s) => s.id === edge.fromSegmentId)!;
  const toSeg = salon.rows
    .find((r) => r.actorId === edge.toActorId)!
    .segments.find((s) => s.id === edge.toSegmentId)!;
  const a = edgeAnchorMs(edge, fromSeg, toSeg);
  assert.ok(a.toMs >= a.fromMs, `edge ${edge.id} anchors backward`);
}

// ---------------------------------------------------------------------------
// Multi-@ queue (Salon backlog): seats @ each other repeatedly while busy,
// several queued turns never post. Every segment caused by an @ — running,
// queued, or still pending — must have exactly one incoming edge landing
// at its waiting start (wakeMs). Only roots and repeat always-policy
// follow-on segments legitimately have no incoming edge.
// ---------------------------------------------------------------------------
const analyst: ActorRef = { id: 'bot_ana', kind: 'bot', displayName: 'Analyst' };
const q0 = t0;
const q = (s: number) => new Date(q0 + s * 1000).toISOString();
const mention = (a: ActorRef) => ({
  id: a.id,
  kind: 'bot' as const,
  displayName: a.displayName,
});
const backlog = buildCollaborationTimeline(
  [
    msg({ id: 'q_h', sender: human, text: 'topic, no @', createdAt: q(0) }),
    // Moderator (always) opens and @s all three seats.
    msg({
      id: 'q_mod',
      sender: moderator,
      text: '@Advocate @Critic @Analyst go',
      createdAt: q(10),
      mentions: [mention(advocate), mention(salonCritic), mention(analyst)],
    }),
    // Critic finishes first, @s Analyst (busy) and Advocate (busy).
    msg({
      id: 'q_cri',
      sender: salonCritic,
      text: '@Analyst @Advocate rebut',
      createdAt: q(40),
      mentions: [mention(analyst), mention(advocate)],
    }),
    // Advocate finishes, @s Analyst again (still busy, second queue entry).
    msg({
      id: 'q_adv',
      sender: advocate,
      text: '@Analyst numbers?',
      createdAt: q(70),
      mentions: [mention(analyst)],
    }),
    // Analyst finally posts first reply, @s Critic.
    msg({
      id: 'q_ana',
      sender: analyst,
      text: '@Critic data says…',
      createdAt: q(120),
      mentions: [mention(salonCritic)],
    }),
    // Analyst posts queued turn 1; queued turn 2 never posts in window.
    msg({ id: 'q_ana2', sender: analyst, text: 'more data', createdAt: q(150) }),
    msg({ id: 'q_cri2', sender: salonCritic, text: 'closing', createdAt: q(180) }),
  ],
  { nowMs: q0 + 180_000 },
);
const incomingBySegment = new Map<string, number>();
for (const e of backlog.edges) {
  incomingBySegment.set(e.toSegmentId, (incomingBySegment.get(e.toSegmentId) ?? 0) + 1);
}
for (const row of backlog.rows) {
  for (const seg of row.segments) {
    if (seg.kind === 'root') continue;
    assert.equal(
      incomingBySegment.get(seg.id) ?? 0,
      1,
      `${row.actorId} segment ${seg.id} (wake ${seg.wakeMs}) must have exactly one incoming arrow`,
    );
    const edge = backlog.edges.find((e) => e.toSegmentId === seg.id)!;
    assert.equal(
      edge.atMs,
      seg.wakeMs,
      `arrow for ${seg.id} lands at its waiting start`,
    );
  }
}
const analystRow = backlog.rows.find((r) => r.actorId === 'bot_ana')!;
assert.equal(analystRow.segments.length, 3, 'Analyst: 1 running + 2 queued turns');
assert.ok(
  analystRow.segments[2]!.wakeMs < analystRow.segments[2]!.startMs,
  'never-posted queued turn still shows waiting span with its arrow',
);

// Arrowhead geometry: tip at final-leg end, direction along final leg, so
// the dialog can draw heads on top of bars (3px lane gap hides under-bar
// markers behind the neighbouring lane).
const drop = handoffArrow({ fromEndX: 100, fromY: 40, toStartX: 100, toY: 48, barH: 5 });
assert.deepEqual(
  { tipX: drop.tipX, tipY: drop.tipY, dirX: drop.dirX, dirY: drop.dirY },
  { tipX: 100, tipY: 44, dirX: 0, dirY: 1 },
  'straight drop into next lane: head points down at waiting start',
);
const rise = handoffArrow({ fromEndX: 100, fromY: 48, toStartX: 100, toY: 40, barH: 5 });
assert.equal(rise.dirY, -1, 'upward handoff head points up');
const elbow = handoffArrow({ fromEndX: 80, fromY: 40, toStartX: 160, toY: 80, barH: 5 });
assert.deepEqual(
  { tipX: elbow.tipX, tipY: elbow.tipY, dirX: elbow.dirX, dirY: elbow.dirY },
  { tipX: 160, tipY: 80, dirX: 1, dirY: 0 },
  'elbow head points into child bar left edge',
);

console.log('OK — collaboration timeline one-row-per-actor + Hub + always-policy (Glass)');
