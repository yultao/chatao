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
  'plain message clears active (consumes one follow-up)',
);

console.log('continuity helpers ok');
