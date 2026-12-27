/**
 * Room transcript cache + prompt formatting. Run: npm test -w @chatao/sdk
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RoomMessage } from '@chatao/protocol';
import { RoomContext } from './room-context.js';
import { formatRoomTranscriptForPrompt } from './transcript.js';

function msg(
  id: string,
  senderId: string,
  kind: 'user' | 'bot',
  displayName: string,
  text: string,
  minute: number,
): RoomMessage {
  return {
    id,
    roomId: 'room_1',
    sender: { id: senderId, kind, displayName },
    text,
    attachments: [],
    createdAt: `2026-12-13T19:${String(minute).padStart(2, '0')}:00.000Z`,
  };
}

const humanAsk = msg('m1', 'user_1', 'user', 'Admin', 'Population of Bellevue?', 39);
const dispatch = msg('m2', 'bot_dispatch', 'bot', 'Dispatcher', 'Survey + Researcher, go.', 39);
const researcher = msg('m3', 'bot_researcher', 'bot', 'Researcher', 'About 140,000 in the city.', 40);
const survey = msg('m4', 'bot_survey', 'bot', 'Survey', 'Scope matters. @Reviewer (id=bot_review kind=bot)', 40);

describe('RoomContext transcript cache', () => {
  it('seeds from room.joined history and appends message.new, deduped by id', () => {
    const ctx = new RoomContext();
    ctx.applyRoomJoined({ roomId: 'room_1', history: [humanAsk, dispatch] });
    ctx.appendMessage(researcher);
    ctx.appendMessage(survey);
    // Duplicate delivery / own ACK must not double-count.
    ctx.appendMessage(survey);
    assert.deepEqual(
      ctx.getHistory('room_1').map((row) => row.id),
      ['m1', 'm2', 'm3', 'm4'],
    );
  });

  it('merges a re-join history window without losing live messages', () => {
    const ctx = new RoomContext();
    ctx.appendMessage(researcher);
    ctx.applyRoomJoined({ roomId: 'room_1', history: [humanAsk, dispatch, researcher] });
    ctx.appendMessage(survey);
    assert.deepEqual(
      ctx.getHistory('room_1').map((row) => row.id),
      ['m1', 'm2', 'm3', 'm4'],
    );
  });

  it('caps the cache and clears it with the room', () => {
    const ctx = new RoomContext(2);
    for (const row of [humanAsk, dispatch, researcher, survey]) {
      ctx.appendMessage(row);
    }
    assert.deepEqual(
      ctx.getHistory('room_1').map((row) => row.id),
      ['m3', 'm4'],
    );
    assert.deepEqual(ctx.getHistory('room_1', 1).map((row) => row.id), ['m4']);
    ctx.clearRoom('room_1');
    assert.deepEqual(ctx.getHistory('room_1'), []);
  });

  it('ignores messages for other rooms in a history window', () => {
    const ctx = new RoomContext();
    ctx.mergeHistory('room_1', [{ ...humanAsk, roomId: 'room_2' }, dispatch]);
    assert.deepEqual(ctx.getHistory('room_1').map((row) => row.id), ['m2']);
  });
});

describe('formatRoomTranscriptForPrompt', () => {
  it('labels senders, own messages, and the latest message; strips routing tokens', () => {
    const text = formatRoomTranscriptForPrompt([humanAsk, dispatch, researcher, survey], {
      selfId: 'bot_review',
      latestMessageId: 'm4',
    });
    assert.match(text, /Messages after your own last message are the current round/);
    assert.match(text, /\[Admin \(user\)\] Population of Bellevue\?/);
    assert.match(text, /\[Researcher \(bot\)\] About 140,000/);
    assert.match(text, /\[Survey \(bot\)\] \[latest message\] Scope matters\. @Reviewer/);
    assert.doesNotMatch(text, /id=bot_review/);
  });

  it('can exclude the latest message when the caller presents it separately', () => {
    const text = formatRoomTranscriptForPrompt([humanAsk, dispatch, survey], {
      selfId: 'bot_dispatch',
      latestMessageId: 'm4',
      excludeLatest: true,
    });
    assert.match(text, /\[You \(Dispatcher, bot\)\]/);
    assert.doesNotMatch(text, /Scope matters/);
  });

  it('reports an empty transcript plainly', () => {
    assert.match(formatRoomTranscriptForPrompt([]), /no earlier messages/);
  });
});
