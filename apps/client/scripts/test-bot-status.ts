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
  mergeLiveBotEvents,
  wakeTargetMessageId,
  type BotRuntimeStatus,
} from '../src/chat/botStatus.ts';

const reader: ActorRef = { id: 'bot_reader', kind: 'bot', displayName: 'Reader' };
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

const running = ev(reader, 'tool_call', '2026-12-13T04:22:01.000Z', 'Running Read…');
const thinking = ev(reader, 'thinking', '2026-12-13T04:22:02.000Z', 'Thinking…');
const streaming = ev(reader, 'status', '2026-12-13T04:22:03.000Z', 'Reading the new file');
const scribeThinking = ev(scribe, 'thinking', '2026-12-13T04:22:02.500Z', 'Scribe thinking');

let live = mergeLiveBotEvents([], running);
live = mergeLiveBotEvents(live, thinking);
live = mergeLiveBotEvents(live, streaming);
live = mergeLiveBotEvents(live, scribeThinking);

const readerCards = live.filter((e) => e.actor.id === reader.id);
assert.equal(readerCards.length, 1, 'one card per bot while phases change');
assert.equal(readerCards[0]!.kind, 'status');
assert.equal(readerCards[0]!.summary, 'Reading the new file');
assert.equal(live.filter((e) => e.actor.id === scribe.id).length, 1);

const shown = inProgressCards([running, thinking, streaming, scribeThinking]);
assert.deepEqual(
  shown.map((e) => `${e.actor.displayName}:${e.kind}`),
  ['Scribe:thinking', 'Reader:status'],
  'timeline renders the latest phase only, oldest card first',
);

const completed = ev(reader, 'completed', '2026-12-13T04:22:04.000Z', 'Replied');
const afterDone = mergeLiveBotEvents(live, completed);
assert.equal(
  afterDone.filter((e) => e.actor.id === reader.id && e.kind !== 'completed').length,
  0,
);
assert.equal(inProgressCards(afterDone).some((e) => e.actor.id === reader.id), false);

const dropped = dropInProgressEvents(live, reader.id);
assert.equal(dropped.some((e) => e.actor.id === reader.id), false, 'reply removes Reader card');
assert.equal(dropped.some((e) => e.actor.id === scribe.id), true, 'other bot card stays');

const status: Record<string, BotRuntimeStatus> = {
  [reader.id]: { kind: 'status', summary: 'Streaming', updatedAt: streaming.createdAt },
  [scribe.id]: { kind: 'thinking', summary: 'Scribe thinking', updatedAt: scribeThinking.createdAt },
};
const cleared = dropInProgressStatus(status, reader.id);
assert.equal(cleared[reader.id], undefined);
assert.equal(cleared[scribe.id]?.kind, 'thinking');

const wake = ev(reader, 'wake', '2026-12-13T04:22:05.000Z', '');
wake.data = { messageId: 'msg_1' };
assert.equal(isActiveKind('wake'), false);
assert.equal(wakeTargetMessageId(wake), 'msg_1');
assert.equal(wakeTargetMessageId(streaming), null);
const afterWake = mergeLiveBotEvents(live, wake);
assert.equal(afterWake.length, live.length, 'wake ack does not replace the stream card');
assert.equal(inProgressCards([wake]).length, 0);

console.log('test-bot-status: ok');
