/**
 * Run: npx tsx apps/client/scripts/test-active-bot.ts
 */
import assert from 'node:assert/strict';
import type { ActorRef, RoomMessage } from '@chatao/protocol';
import { nextActiveBotLabel } from '../src/chat/activeBot.ts';

const viewer: ActorRef = { id: 'user_1', kind: 'user', displayName: 'Ada' };
const botA: ActorRef = { id: 'bot_a', kind: 'bot', displayName: 'Clip' };
const botB: ActorRef = { id: 'bot_b', kind: 'bot', displayName: 'Proof' };
const other: ActorRef = { id: 'user_2', kind: 'user', displayName: 'Bob' };
const members = [viewer, botA, botB, other];

function msg(
  partial: Partial<RoomMessage> & Pick<RoomMessage, 'sender' | 'text'>,
): RoomMessage {
  return {
    id: partial.id ?? 'm1',
    roomId: 'room_1',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  };
}

assert.deepEqual(
  nextActiveBotLabel({
    prev: null,
    message: msg({
      sender: viewer,
      text: 'hi @Clip',
      mentions: [{ id: 'bot_a', kind: 'bot', displayName: 'Clip' }],
    }),
    viewerId: viewer.id,
    members,
  }),
  { id: 'bot_a', displayName: 'Clip' },
);

assert.deepEqual(
  nextActiveBotLabel({
    prev: { id: 'bot_a', displayName: 'Clip' },
    message: msg({ sender: viewer, text: 'one more thing' }),
    viewerId: viewer.id,
    members,
  }),
  { id: 'bot_a', displayName: 'Clip' },
  'plain follow-up keeps label',
);

assert.deepEqual(
  nextActiveBotLabel({
    prev: { id: 'bot_a', displayName: 'Clip' },
    message: msg({ sender: viewer, text: 'and another' }),
    viewerId: viewer.id,
    members,
  }),
  { id: 'bot_a', displayName: 'Clip' },
  'later plain message still keeps label',
);

assert.equal(
  nextActiveBotLabel({
    prev: { id: 'bot_a', displayName: 'Clip' },
    message: msg({
      sender: viewer,
      text: '@Bob',
      mentions: [{ id: 'user_2', kind: 'user', displayName: 'Bob' }],
    }),
    viewerId: viewer.id,
    members,
  }),
  null,
  '@ of another person clears label',
);

assert.deepEqual(
  nextActiveBotLabel({
    prev: { id: 'bot_a', displayName: 'Clip' },
    message: msg({
      sender: viewer,
      text: '@Ada',
      mentions: [{ id: 'user_1', kind: 'user', displayName: 'Ada' }],
    }),
    viewerId: viewer.id,
    members,
  }),
  { id: 'bot_a', displayName: 'Clip' },
  'human @ of themselves keeps label',
);

assert.deepEqual(
  nextActiveBotLabel({
    prev: { id: 'bot_a', displayName: 'Clip' },
    message: msg({
      sender: viewer,
      text: '@Proof',
      mentions: [{ id: 'bot_b', kind: 'bot', displayName: 'Proof' }],
    }),
    viewerId: viewer.id,
    members,
  }),
  { id: 'bot_b', displayName: 'Proof' },
  '@ of another bot switches label',
);

assert.deepEqual(
  nextActiveBotLabel({
    prev: { id: 'bot_a', displayName: 'Clip' },
    message: msg({ sender: botA, text: 'sure' }),
    viewerId: viewer.id,
    members,
  }),
  { id: 'bot_a', displayName: 'Clip' },
  'active bot speaking keeps label',
);

assert.equal(
  nextActiveBotLabel({
    prev: { id: 'bot_a', displayName: 'Clip' },
    message: msg({ sender: other, text: 'excuse me' }),
    viewerId: viewer.id,
    members,
  }),
  null,
  'other human clears label',
);

assert.equal(
  nextActiveBotLabel({
    prev: { id: 'bot_a', displayName: 'Clip' },
    message: msg({ sender: botB, text: 'hello' }),
    viewerId: viewer.id,
    members,
  }),
  null,
  'other bot clears label',
);

const parent = msg({ id: 'parent', sender: botA, text: 'prior' });
assert.deepEqual(
  nextActiveBotLabel({
    prev: null,
    message: msg({
      sender: viewer,
      text: 'follow',
      replyToMessageId: 'parent',
    }),
    viewerId: viewer.id,
    members,
    replyParent: parent,
  }),
  { id: 'bot_a', displayName: 'Clip' },
  'reply-to bot sets label',
);

console.log('activeBot label helpers ok');
