/**
 * Run: npx tsx apps/client/scripts/test-bot-status.ts
 */
import assert from 'node:assert/strict';
import type { ActorRef, EventNewPayload } from '@chatao/protocol';
import {
  dropInProgressEvents,
  dropInProgressStatus,
  inProgressCards,
  isActiveKind,
  isBotBusy,
  mergeLiveBotEvents,
  wakeTargetMessageId,
  type BotRuntimeStatus,
} from '../src/chat/botStatus.ts';

const scribePeer: ActorRef = { id: 'bot_alpha', kind: 'bot', displayName: 'Alpha' };
const scribe: ActorRef = { id: 'bot_scribe', kind: 'bot', displayName: 'Scribe' };

function ev(
  actor: ActorRef,
  kind: EventNewPayload['kind'],
  createdAt: string,
  summary: string,
): EventNewPayload {
  return {
    eventId: `${actor.id}-${kind}-${createdAt}`,
    roomId: 'room_docs',
    actor,
    kind,
    summary,
    createdAt,
  };
}

const running = ev(scribePeer, 'tool_call', '2026-12-13T04:22:01.000Z', 'Running Read…');
const thinking = ev(scribePeer, 'thinking', '2026-12-13T04:22:02.000Z', 'Thinking…');
const streaming = ev(scribePeer, 'status', '2026-12-13T04:22:03.000Z', 'Reading the new file');
const scribeThinking = ev(scribe, 'thinking', '2026-12-13T04:22:02.500Z', 'Scribe thinking');

let live = mergeLiveBotEvents([], running);
live = mergeLiveBotEvents(live, thinking);
live = mergeLiveBotEvents(live, streaming);
live = mergeLiveBotEvents(live, scribeThinking);

const peerCards = live.filter((e) => e.actor.id === scribePeer.id);
assert.equal(peerCards.length, 1, 'one card per bot while phases change');
assert.equal(peerCards[0]!.kind, 'status');
assert.equal(peerCards[0]!.summary, 'Reading the new file');
assert.equal(live.filter((e) => e.actor.id === scribe.id).length, 1);

const shown = inProgressCards([running, thinking, streaming, scribeThinking]);
assert.deepEqual(
  shown.map((e) => `${e.actor.displayName}:${e.kind}`),
  ['Scribe:thinking', 'Alpha:status'],
  'timeline renders the latest phase only, oldest card first',
);

const completed = ev(scribePeer, 'completed', '2026-12-13T04:22:04.000Z', 'Replied');
const afterDone = mergeLiveBotEvents(live, completed);
assert.equal(
  afterDone.filter((e) => e.actor.id === scribePeer.id && e.kind !== 'completed').length,
  0,
);
assert.equal(inProgressCards(afterDone).some((e) => e.actor.id === scribePeer.id), false);

const dropped = dropInProgressEvents(live, scribePeer.id);
assert.equal(dropped.some((e) => e.actor.id === scribePeer.id), false, 'reply removes Alpha card');
assert.equal(dropped.some((e) => e.actor.id === scribe.id), true, 'other bot card stays');

const status: Record<string, BotRuntimeStatus> = {
  [scribePeer.id]: { kind: 'status', summary: 'Streaming', updatedAt: streaming.createdAt },
  [scribe.id]: { kind: 'thinking', summary: 'Scribe thinking', updatedAt: scribeThinking.createdAt },
};
const cleared = dropInProgressStatus(status, scribePeer.id);
assert.equal(cleared[scribePeer.id], undefined);
assert.equal(cleared[scribe.id]?.kind, 'thinking');

const wake = ev(scribePeer, 'wake', '2026-12-13T04:22:05.000Z', '');
wake.data = { messageId: 'msg_1' };
assert.equal(isActiveKind('wake'), false);
assert.equal(wakeTargetMessageId(wake), 'msg_1');
assert.equal(wakeTargetMessageId(streaming), null);
const afterWake = mergeLiveBotEvents(live, wake);
assert.equal(afterWake.length, live.length, 'wake ack does not replace the stream card');
assert.equal(inProgressCards([wake]).length, 0);

// Thinking survives a phase change to tool_call (card replaced, body kept).
const thinkEv = ev(scribe, 'thinking', '2026-12-13T04:23:00.000Z', 'Thinking…');
thinkEv.data = { stream: true, stream_channel: 'thinking', thinking: 'long reasoning so far' };
const toolEv = ev(scribe, 'tool_call', '2026-12-13T04:23:01.000Z', 'Running Bash…');
toolEv.data = { stream: true, stream_channel: 'tool', tool: 'Bash', text: 'Running Bash…' };
let phase = mergeLiveBotEvents([], thinkEv);
phase = mergeLiveBotEvents(phase, toolEv);
assert.equal(phase.length, 1, 'still one card per bot');
assert.equal(
  (phase[0]!.data as Record<string, unknown>).thinking,
  'long reasoning so far',
  'accumulated thinking carried into tool phase',
);

// Member-list breathing dot: busy only mid-turn, not idle/terminal/absent.
assert.equal(isBotBusy(undefined), false);
assert.equal(isBotBusy({ kind: 'thinking', updatedAt: 't' }), true);
assert.equal(isBotBusy({ kind: 'tool_call', updatedAt: 't' }), true);
assert.equal(isBotBusy({ kind: 'status', updatedAt: 't' }), true);
assert.equal(isBotBusy({ kind: 'completed', updatedAt: 't' }), false);
assert.equal(isBotBusy({ kind: 'failed', updatedAt: 't' }), false);
assert.equal(isBotBusy({ kind: 'wake', updatedAt: 't' }), false);

console.log('test-bot-status: ok');
