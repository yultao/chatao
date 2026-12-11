/**
 * Focused routing / mention tests (node:test).
 * Run: npm test -w @chatao/protocol
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  mentionedBotIds,
  parseAnnotatedMentions,
  mentionsFromMessage,
} from './mentions.js';
import { shouldAutoAct } from './routing.js';
import type { ActorRef } from './actors.js';

const designer: ActorRef = {
  id: 'bot_seed_designer',
  kind: 'bot',
  displayName: 'Designer',
};
const developer: ActorRef = {
  id: 'bot_seed_developer',
  kind: 'bot',
  displayName: 'Developer',
};
const tester: ActorRef = {
  id: 'bot_seed_tester',
  kind: 'bot',
  displayName: 'Tester',
};
const human: ActorRef = {
  id: 'user_1',
  kind: 'user',
  displayName: 'G',
};

describe('parseAnnotatedMentions', () => {
  it('resolves @Name (id=… kind=bot) to structured bot mention', () => {
    const text =
      '@Developer (id=bot_seed_developer kind=bot) please implement the design';
    const parsed = parseAnnotatedMentions(text);
    assert.equal(parsed.length, 1);
    assert.deepEqual(parsed[0], {
      id: 'bot_seed_developer',
      kind: 'bot',
      displayName: 'Developer',
      range: { start: 0, end: '@Developer (id=bot_seed_developer kind=bot)'.length },
    });
    assert.deepEqual(mentionedBotIds(parsed), ['bot_seed_developer']);
  });

  it('allows no space before parenthesis', () => {
    const parsed = parseAnnotatedMentions(
      '@Developer(id=bot_seed_developer kind=bot) go',
    );
    assert.equal(parsed[0]?.id, 'bot_seed_developer');
    assert.equal(parsed[0]?.kind, 'bot');
  });

  it('resolves fullwidth （id=… kind=bot） annotations', () => {
    const text = '@Developer（id=bot_seed_developer kind=bot） please implement';
    const parsed = parseAnnotatedMentions(text);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]?.id, 'bot_seed_developer');
    assert.equal(parsed[0]?.kind, 'bot');
    assert.equal(parsed[0]?.displayName, 'Developer');
    assert.equal(parsed[0]?.range?.end, '@Developer（id=bot_seed_developer kind=bot）'.length);
  });

  it('ignores bare @Name without id/kind annotation', () => {
    assert.deepEqual(parseAnnotatedMentions('@Developer please implement'), []);
  });
});

describe('shouldAutoAct peer cascade + annotated mentions', () => {
  it('open room: peer bot without mention does not cascade', () => {
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text: 'Design is ready for implementation.',
      botAutoAct: 'mention',
      roomPolicy: 'open',
    });
    assert.deepEqual(decision, { act: false, reason: 'not_mentioned' });
  });

  it('open room: annotated @mention from peer bot wakes target', () => {
    const text =
      '@Developer (id=bot_seed_developer kind=bot) design is ready — please implement.';
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text,
      // No structured mentions[] — only annotated text (LLM handoff).
      botAutoAct: 'mention',
      roomPolicy: 'open',
    });
    assert.deepEqual(decision, { act: true, via: 'mention' });
  });

  it('mention_only room: annotated peer @mention wakes target', () => {
    const text =
      '@Developer (id=bot_seed_developer kind=bot) xxxx';
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text,
      botAutoAct: 'always',
      roomPolicy: 'mention_only',
    });
    assert.deepEqual(decision, { act: true, via: 'mention' });
  });

  it('open room: human still always-acts without @', () => {
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: human,
      text: 'please build this',
      botAutoAct: 'mention',
      roomPolicy: 'open',
    });
    assert.deepEqual(decision, { act: true, via: 'always' });
  });

  it('merges structured mentions with annotated text', () => {
    const text = 'Also ping @Tester (id=bot_seed_tester kind=bot)';
    const merged = mentionsFromMessage({
      text,
      mentions: [{ id: 'bot_seed_developer', kind: 'bot', displayName: 'Developer' }],
    });
    assert.deepEqual(mentionedBotIds(merged).sort(), [
      'bot_seed_developer',
      'bot_seed_tester',
    ]);
  });

  it('peer A @ B must not wake prior speaker C via reply-to continuity', () => {
    // 研 handoff: Developer @Tester while replying to Designer's message.
    // Designer must stay quiet — only Tester wakes.
    const text =
      '@Tester (id=bot_seed_tester kind=bot) implementation ready — please verify.';
    const designerDecision = shouldAutoAct({
      botId: designer.id,
      sender: developer,
      text,
      botAutoAct: 'mention',
      roomPolicy: 'mention_only',
      autoActContinuity: true,
      autoActContext: { replyToBotId: designer.id },
    });
    const testerDecision = shouldAutoAct({
      botId: tester.id,
      sender: developer,
      text,
      botAutoAct: 'mention',
      roomPolicy: 'mention_only',
      autoActContinuity: true,
      autoActContext: { replyToBotId: designer.id },
    });
    assert.deepEqual(designerDecision, { act: false, reason: 'not_mentioned' });
    assert.deepEqual(testerDecision, { act: true, via: 'mention' });
  });

  it('peer reply-to continuity alone does not wake prior assigner', () => {
    // Even without an @ on the peer message, reply-to must not re-wake Designer.
    const decision = shouldAutoAct({
      botId: designer.id,
      sender: developer,
      text: 'Working on the design now.',
      botAutoAct: 'mention',
      roomPolicy: 'mention_only',
      autoActContinuity: true,
      autoActContext: { replyToBotId: designer.id },
    });
    assert.deepEqual(decision, { act: false, reason: 'not_mentioned' });
  });

  it('human continuity still wakes via reply-to without @', () => {
    const decision = shouldAutoAct({
      botId: designer.id,
      sender: human,
      text: 'one more detail on the design',
      botAutoAct: 'mention',
      roomPolicy: 'mention_only',
      autoActContinuity: true,
      autoActContext: { replyToBotId: designer.id },
    });
    assert.deepEqual(decision, { act: true, via: 'continuation' });
  });
});
