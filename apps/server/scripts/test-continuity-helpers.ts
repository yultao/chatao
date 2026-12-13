/**
 * Unit checks for human↔bot continuity helpers (no DB).
 * Run: npx tsx apps/server/scripts/test-continuity-helpers.ts
 */
import assert from 'node:assert/strict';
import {
  nextActiveBotAfterHumanMessage,
  shouldBreakContinuityForSpeaker,
} from '../src/ws/auto-act-context.js';

assert.equal(
  shouldBreakContinuityForSpeaker({
    activeUserId: 'u1',
    activeBotId: 'b1',
    senderId: 'u1',
    senderKind: 'user',
  }),
  false,
  'own human message does not break via interrupt path',
);

assert.equal(
  shouldBreakContinuityForSpeaker({
    activeUserId: 'u1',
    activeBotId: 'b1',
    senderId: 'b1',
    senderKind: 'bot',
  }),
  false,
  'active bot speaking does not break',
);

assert.equal(
  shouldBreakContinuityForSpeaker({
    activeUserId: 'u1',
    activeBotId: 'b1',
    senderId: 'u2',
    senderKind: 'user',
  }),
  true,
  'other human breaks continuity',
);

assert.equal(
  shouldBreakContinuityForSpeaker({
    activeUserId: 'u1',
    activeBotId: 'b1',
    senderId: 'b2',
    senderKind: 'bot',
  }),
  true,
  'other bot breaks continuity',
);

assert.equal(
  nextActiveBotAfterHumanMessage({ mentionedBotIds: ['b1', 'b2'] }),
  'b1',
  'first @mentioned bot becomes active',
);

assert.equal(
  nextActiveBotAfterHumanMessage({
    mentionedBotIds: [],
    replyToBotId: 'b9',
  }),
  'b9',
  'reply-to bot becomes active',
);

assert.equal(
  nextActiveBotAfterHumanMessage({ mentionedBotIds: [] }),
  null,
  'plain message with no active bot stays clear',
);

assert.equal(
  nextActiveBotAfterHumanMessage({
    mentionedBotIds: [],
    priorActiveBotId: 'b1',
  }),
  'b1',
  'plain message keeps the active bot',
);

assert.equal(
  nextActiveBotAfterHumanMessage({
    mentionedBotIds: [],
    priorActiveBotId: 'b1',
    senderId: 'u1',
    mentions: [{ id: 'u1', kind: 'user' }],
  }),
  'b1',
  'human @ of themselves keeps the active bot',
);

assert.equal(
  nextActiveBotAfterHumanMessage({
    mentionedBotIds: [],
    priorActiveBotId: 'b1',
    senderId: 'u1',
    mentions: [{ id: 'u2', kind: 'user' }],
  }),
  null,
  '@ of another person ends continuity',
);

assert.equal(
  nextActiveBotAfterHumanMessage({
    mentionedBotIds: ['b2'],
    priorActiveBotId: 'b1',
  }),
  'b2',
  '@ of another bot switches the active bot',
);

assert.equal(
  nextActiveBotAfterHumanMessage({
    mentionedBotIds: [],
    priorActiveBotId: 'b1',
    senderId: 'u1',
    replyToBotId: 'b1',
    mentions: [{ id: 'u2', kind: 'user' }],
  }),
  null,
  '@ of another person ends continuity even on a reply',
);

console.log('continuity helpers ok');
