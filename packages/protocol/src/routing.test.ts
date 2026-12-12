/**
 * Focused routing / mention tests (node:test).
 * Run: npm test -w @chatao/protocol
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  mentionedBotIds,
  parseAnnotatedMentions,
  parseRosterMentions,
  mentionsFromMessage,
  enrichMentionsForSend,
  stripDisallowedPeerMentions,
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

/** Dev Team roster used for send-side bare-@Name enrich (SDK / UI). */
const devTeamRoster: ActorRef[] = [designer, developer, tester, human];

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

describe('parseRosterMentions + enrichMentionsForSend (send-side only)', () => {
  it('resolves bare @Developer against room roster', () => {
    const text = '@Developer please implement the design';
    const parsed = parseRosterMentions(text, devTeamRoster);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]?.id, 'bot_seed_developer');
    assert.equal(parsed[0]?.kind, 'bot');
    assert.deepEqual(mentionedBotIds(parsed), ['bot_seed_developer']);
  });

  it('enrichMentionsForSend merges bare @Name when members provided', () => {
    const text = 'Design ready — @Developer implement this.';
    const merged = enrichMentionsForSend({ text, members: devTeamRoster });
    assert.deepEqual(mentionedBotIds(merged), ['bot_seed_developer']);
  });

  it('mentionsFromMessage does not roster-guess bare @Name (wake path)', () => {
    assert.deepEqual(
      mentionedBotIds(mentionsFromMessage({ text: '@Developer please implement' })),
      [],
    );
  });

  it('prefers longest display name (EchoBot over Echo)', () => {
    const echo: ActorRef = { id: 'bot_echo', kind: 'bot', displayName: 'Echo' };
    const echoBot: ActorRef = { id: 'bot_echobot', kind: 'bot', displayName: 'EchoBot' };
    const merged = enrichMentionsForSend({
      text: 'Hey @EchoBot run checks',
      members: [echo, echoBot],
    });
    assert.deepEqual(mentionedBotIds(merged), ['bot_echobot']);
  });

  it('does not match @Developer inside @Developers', () => {
    assert.deepEqual(
      parseRosterMentions('@Developers please', [developer]),
      [],
    );
  });
});

describe('shouldAutoAct peer cascade + structured mentions', () => {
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
      // No structured mentions[] — only annotated text (optional redundant signal).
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
    // Dev Team handoff: Developer @Tester while replying to Designer's message.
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

  it('mention_only: bare peer @Developer without mentions[] does not wake', () => {
    // Standard path: bare text alone is not a wake signal. Senders must
    // enrichMentionsForSend → mentions[] before message.send.
    const text = '@Developer design is ready — please implement.';
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text,
      botAutoAct: 'mention',
      roomPolicy: 'mention_only',
    });
    assert.deepEqual(decision, { act: false, reason: 'not_mentioned' });
  });

  it('send-shaped: enrichMentionsForSend → shouldAutoAct via structured mentions[]', () => {
    const text = '@Developer implement this design doc.';
    const mentions = enrichMentionsForSend({ text, members: devTeamRoster });
    assert.deepEqual(mentionedBotIds(mentions), ['bot_seed_developer']);
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text,
      mentions,
      botAutoAct: 'mention',
      roomPolicy: 'mention_only',
    });
    assert.deepEqual(decision, { act: true, via: 'mention' });
  });

  it('structured A @ B still does not wake prior speaker C', () => {
    const text = '@Tester implementation ready — please verify.';
    const mentions = enrichMentionsForSend({ text, members: devTeamRoster });
    const designerDecision = shouldAutoAct({
      botId: designer.id,
      sender: developer,
      text,
      mentions,
      botAutoAct: 'mention',
      roomPolicy: 'mention_only',
      autoActContinuity: true,
      autoActContext: { replyToBotId: designer.id },
    });
    const testerDecision = shouldAutoAct({
      botId: tester.id,
      sender: developer,
      text,
      mentions,
      botAutoAct: 'mention',
      roomPolicy: 'mention_only',
      autoActContinuity: true,
      autoActContext: { replyToBotId: designer.id },
    });
    assert.deepEqual(designerDecision, { act: false, reason: 'not_mentioned' });
    assert.deepEqual(testerDecision, { act: true, via: 'mention' });
  });
});

const briefBot: ActorRef = {
  id: 'bot_seed_brief',
  kind: 'bot',
  displayName: 'Brief',
};
const outlineBot: ActorRef = {
  id: 'bot_seed_outline',
  kind: 'bot',
  displayName: 'Outline',
};
const composeBot: ActorRef = {
  id: 'bot_seed_compose',
  kind: 'bot',
  displayName: 'Compose',
};
const polishBot: ActorRef = {
  id: 'bot_seed_polish',
  kind: 'bot',
  displayName: 'Polish',
};
const chainRoster: ActorRef[] = [briefBot, outlineBot, composeBot, polishBot];

describe('stripDisallowedPeerMentions (Chain sequential handoff)', () => {
  it('keeps the next bot and drops a later role at the end of the reply', () => {
    const text = [
      'Goal: ship the launch note. Audience: existing users.',
      '@Outline (id=bot_seed_outline kind=bot) outline from this.',
      '@Compose (id=bot_seed_compose kind=bot) compose from this.',
    ].join('\n');
    const stripped = stripDisallowedPeerMentions(text, chainRoster, ['Outline']);
    assert.equal(
      stripped,
      'Goal: ship the launch note. Audience: existing users.\n@Outline (id=bot_seed_outline kind=bot) outline from this.',
    );
    const mentions = enrichMentionsForSend({ text: stripped, members: chainRoster });
    assert.deepEqual(mentionedBotIds(mentions), ['bot_seed_outline']);
    assert.deepEqual(
      shouldAutoAct({
        botId: outlineBot.id,
        sender: briefBot,
        text: stripped,
        mentions,
        botAutoAct: 'mention',
        roomPolicy: 'mention_only',
      }),
      { act: true, via: 'mention' },
    );
    assert.deepEqual(
      shouldAutoAct({
        botId: composeBot.id,
        sender: briefBot,
        text: stripped,
        mentions,
        botAutoAct: 'mention',
        roomPolicy: 'mention_only',
      }),
      { act: false, reason: 'not_mentioned' },
    );
  });

  it('drops bare @Compose and @Polish trailers but keeps @Outline', () => {
    const text = 'Brief ready.\n@Outline outline from this\n@Compose @Polish';
    const stripped = stripDisallowedPeerMentions(text, chainRoster, ['Outline']);
    assert.match(stripped, /@Outline outline from this/);
    assert.doesNotMatch(stripped, /@Compose/);
    assert.doesNotMatch(stripped, /@Polish/);
    assert.deepEqual(
      mentionedBotIds(enrichMentionsForSend({ text: stripped, members: chainRoster })),
      ['bot_seed_outline'],
    );
  });

  it('does not re-wake the previous stage (no second post back up the chain)', () => {
    const text = [
      '1. Intro',
      '2. Body',
      '@Compose (id=bot_seed_compose kind=bot) compose from this',
      '@Brief (id=bot_seed_brief kind=bot) for your awareness',
    ].join('\n');
    const stripped = stripDisallowedPeerMentions(text, chainRoster, ['Compose']);
    const mentions = enrichMentionsForSend({ text: stripped, members: chainRoster });
    assert.deepEqual(mentionedBotIds(mentions), ['bot_seed_compose']);
    assert.doesNotMatch(stripped, /@Brief/);
    assert.deepEqual(
      shouldAutoAct({
        botId: briefBot.id,
        sender: outlineBot,
        text: stripped,
        mentions,
        botAutoAct: 'mention',
        roomPolicy: 'mention_only',
        autoActContinuity: true,
        autoActContext: { replyToBotId: briefBot.id },
      }),
      { act: false, reason: 'not_mentioned' },
    );
  });

  it('last stage strips every peer mention, including fullwidth annotations', () => {
    const text =
      'Final note for the human.\n@Brief（id=bot_seed_brief kind=bot） thanks\n@Outline please';
    const stripped = stripDisallowedPeerMentions(text, chainRoster, []);
    assert.equal(stripped, 'Final note for the human.');
    assert.deepEqual(
      mentionedBotIds(enrichMentionsForSend({ text: stripped, members: chainRoster })),
      [],
    );
  });

  it('leaves a long same-line deliverable in place when a later role is only a token', () => {
    const body = `Goal: ${'detail '.repeat(40)}`.trim();
    const text = `${body} @Compose aside @Outline outline from this`;
    const stripped = stripDisallowedPeerMentions(text, chainRoster, ['Outline']);
    assert.match(stripped, /Goal:/);
    assert.match(stripped, /@Outline outline from this/);
    assert.doesNotMatch(stripped, /@Compose/);
  });

  it('enrichMentionsForSend still wakes every named peer when strip is not applied', () => {
    const text = '@Outline go\n@Compose go';
    const mentions = enrichMentionsForSend({ text, members: chainRoster });
    assert.deepEqual(mentionedBotIds(mentions).sort(), [
      'bot_seed_compose',
      'bot_seed_outline',
    ]);
  });
});
