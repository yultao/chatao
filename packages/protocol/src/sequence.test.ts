/**
 * Room sequence (ordered handoff). Run: npm test -w @chatao/protocol
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mentionedBotIds, mentionsFromMessage } from './mentions.js';
import {
  applyRoomSequence,
  normalizeRoomBotSequence,
  parseStoredRoomBotSequence,
} from './sequence.js';
import type { MessageMention } from './mentions.js';

const brief = { id: 'bot_seed_brief', kind: 'bot', displayName: 'Brief' };
const outline = { id: 'bot_seed_outline', kind: 'bot', displayName: 'Outline' };
const compose = { id: 'bot_seed_compose', kind: 'bot', displayName: 'Compose' };
const polish = { id: 'bot_seed_polish', kind: 'bot', displayName: 'Polish' };
const human = { id: 'user_1', kind: 'user', displayName: 'G' };

const chain = [brief.id, outline.id, compose.id, polish.id];
const members = [brief, outline, compose, polish, human];

function botIds(mentions: readonly MessageMention[]): string[] {
  return mentionedBotIds(mentions);
}

describe('parseStoredRoomBotSequence', () => {
  it('treats null, blank, and invalid JSON as no sequence', () => {
    assert.deepEqual(parseStoredRoomBotSequence(null), []);
    assert.deepEqual(parseStoredRoomBotSequence(''), []);
    assert.deepEqual(parseStoredRoomBotSequence('nope'), []);
    assert.deepEqual(parseStoredRoomBotSequence('{"a":1}'), []);
  });

  it('keeps order and drops blanks and duplicates', () => {
    assert.deepEqual(
      parseStoredRoomBotSequence(JSON.stringify([' bot_a ', 'bot_b', 'bot_a', '', 3])),
      ['bot_a', 'bot_b'],
    );
    assert.deepEqual(normalizeRoomBotSequence(['bot_b', 'bot_a']), ['bot_b', 'bot_a']);
  });
});

describe('applyRoomSequence', () => {
  it('leaves mentions unchanged when the room has no sequence', () => {
    const text = '@Outline (id=bot_seed_outline kind=bot) go';
    const mentions: MessageMention[] = [
      { id: outline.id, kind: 'bot', displayName: 'Outline' },
    ];
    const result = applyRoomSequence({
      sender: brief,
      sequence: [],
      text,
      mentions,
      members,
    });
    assert.equal(result.applied, false);
    assert.equal(result.text, text);
    assert.deepEqual(result.mentions, mentions);
    assert.equal(
      applyRoomSequence({ sender: brief, text, mentions, members }).applied,
      false,
    );
  });

  it('leaves mentions unchanged when the sender is not on the sequence', () => {
    const text = 'Ask @Compose (id=bot_seed_compose kind=bot)';
    const mentions: MessageMention[] = [
      { id: compose.id, kind: 'bot', displayName: 'Compose' },
    ];
    const result = applyRoomSequence({
      sender: { id: 'bot_seed_designer', kind: 'bot' },
      sequence: chain,
      text,
      mentions,
      members,
    });
    assert.equal(result.applied, false);
    assert.equal(result.text, text);
    assert.deepEqual(botIds(result.mentions), [compose.id]);
  });

  it('does not rewrite a human send even if that id is listed', () => {
    const text = '@Brief (id=bot_seed_brief kind=bot)';
    const result = applyRoomSequence({
      sender: { id: brief.id, kind: 'user' },
      sequence: chain,
      text,
      mentions: [{ id: brief.id, kind: 'bot', displayName: 'Brief' }],
      members,
    });
    assert.equal(result.applied, false);
    assert.equal(result.text, text);
  });

  it('replaces model mentions with exactly the next bot', () => {
    const text =
      'Brief is ready. @Compose (id=bot_seed_compose kind=bot) and @G (id=user_1 kind=user)';
    const result = applyRoomSequence({
      sender: brief,
      sequence: chain,
      text,
      mentions: mentionsFromMessage({ text }),
      members,
    });
    assert.equal(result.applied, true);
    assert.deepEqual(botIds(result.mentions), [outline.id]);
    assert.equal(result.mentions.length, 1);
    assert.equal(result.mentions[0]?.kind, 'bot');
    assert.equal(result.mentions[0]?.displayName, 'Outline');
    assert.match(result.text, /@Outline \(id=bot_seed_outline kind=bot\)/);
    assert.doesNotMatch(result.text, /bot_seed_compose/);
    assert.doesNotMatch(result.text, /kind=user/);
    const roundTrip = mentionsFromMessage({
      text: result.text,
      mentions: result.mentions,
    });
    assert.deepEqual(mentionedBotIds(roundTrip), [outline.id]);
    assert.equal(roundTrip.length, 1);
  });

  it('still names the next bot when the model mentioned nobody', () => {
    const result = applyRoomSequence({
      sender: outline,
      sequence: chain,
      text: 'Sections: one, two.',
      mentions: [],
      members,
    });
    assert.deepEqual(botIds(result.mentions), [compose.id]);
    assert.match(result.text, /^Sections: one, two\.\n\n@Compose \(id=bot_seed_compose kind=bot\)$/);
  });

  it('clears peer mentions on the last step and keeps a user mention', () => {
    const text =
      'Final. @Brief (id=bot_seed_brief kind=bot) @G (id=user_1 kind=user)';
    const result = applyRoomSequence({
      sender: polish,
      sequence: chain,
      text,
      mentions: mentionsFromMessage({ text }),
      members,
    });
    assert.equal(result.applied, true);
    assert.deepEqual(botIds(result.mentions), []);
    assert.deepEqual(
      result.mentions.map((mention) => mention.id),
      [human.id],
    );
    assert.equal(result.mentions[0]?.kind, 'user');
    assert.doesNotMatch(result.text, /kind=bot/);
    assert.match(result.text, /@G \(id=user_1 kind=user\)/);
    const roundTrip = mentionsFromMessage({
      text: result.text,
      mentions: result.mentions,
    });
    assert.deepEqual(mentionedBotIds(roundTrip), []);
    assert.equal(roundTrip.some((mention) => mention.id === human.id), true);
  });

  it('uses the bot id as the token when the display name has spaces', () => {
    const result = applyRoomSequence({
      sender: brief,
      sequence: [brief.id, outline.id],
      text: 'ready',
      members: [{ id: outline.id, kind: 'bot', displayName: 'Next Outline' }],
    });
    assert.equal(result.mentions[0]?.displayName, 'Next Outline');
    assert.match(result.text, /@bot_seed_outline \(id=bot_seed_outline kind=bot\)/);
    assert.deepEqual(mentionedBotIds(mentionsFromMessage(result)), [outline.id]);
  });
});
