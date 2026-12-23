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
} from './mentions.js';
import {
  parseAutoActMode,
  parseRoomAutoActPolicy,
  resolveEffectiveAutoAct,
  roomAutoActPolicyForFlow,
  shouldAutoAct,
} from './routing.js';
import type { ActorRef } from './actors.js';

const designer: ActorRef = {
  id: 'bot_seed_architect',
  kind: 'bot',
  displayName: 'Architect',
};
const developer: ActorRef = {
  id: 'bot_seed_engineer',
  kind: 'bot',
  displayName: 'Engineer',
};
const tester: ActorRef = {
  id: 'bot_seed_tester',
  kind: 'bot',
  displayName: 'Tester',
};
const human: ActorRef = {
  id: 'user_1',
  kind: 'user',
  displayName: 'Ada',
};

/** Devs roster used for send-side bare-@Name enrich (SDK / UI). */
const devTeamRoster: ActorRef[] = [designer, developer, tester, human];

describe('parseAnnotatedMentions', () => {
  it('resolves @Name (id=… kind=bot) to structured bot mention', () => {
    const text =
      '@Engineer (id=bot_seed_engineer kind=bot) please implement the design';
    const parsed = parseAnnotatedMentions(text);
    assert.equal(parsed.length, 1);
    assert.deepEqual(parsed[0], {
      id: 'bot_seed_engineer',
      kind: 'bot',
      displayName: 'Engineer',
      range: { start: 0, end: '@Engineer (id=bot_seed_engineer kind=bot)'.length },
    });
    assert.deepEqual(mentionedBotIds(parsed), ['bot_seed_engineer']);
  });

  it('allows no space before parenthesis', () => {
    const parsed = parseAnnotatedMentions(
      '@Engineer(id=bot_seed_engineer kind=bot) go',
    );
    assert.equal(parsed[0]?.id, 'bot_seed_engineer');
    assert.equal(parsed[0]?.kind, 'bot');
  });

  it('resolves fullwidth （id=… kind=bot） annotations', () => {
    const text = '@Engineer（id=bot_seed_engineer kind=bot） please implement';
    const parsed = parseAnnotatedMentions(text);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]?.id, 'bot_seed_engineer');
    assert.equal(parsed[0]?.kind, 'bot');
    assert.equal(parsed[0]?.displayName, 'Engineer');
    assert.equal(parsed[0]?.range?.end, '@Engineer（id=bot_seed_engineer kind=bot）'.length);
  });

  it('ignores bare @Name without id/kind annotation', () => {
    assert.deepEqual(parseAnnotatedMentions('@Engineer please implement'), []);
  });
});

describe('parseRosterMentions + enrichMentionsForSend (send-side only)', () => {
  it('resolves bare @Engineer against room roster', () => {
    const text = '@Engineer please implement the design';
    const parsed = parseRosterMentions(text, devTeamRoster);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]?.id, 'bot_seed_engineer');
    assert.equal(parsed[0]?.kind, 'bot');
    assert.deepEqual(mentionedBotIds(parsed), ['bot_seed_engineer']);
  });

  it('enrichMentionsForSend merges bare @Name when members provided', () => {
    const text = 'Design ready — @Engineer implement this.';
    const merged = enrichMentionsForSend({ text, members: devTeamRoster });
    assert.deepEqual(mentionedBotIds(merged), ['bot_seed_engineer']);
  });

  it('mentionsFromMessage does not roster-guess bare @Name (wake path)', () => {
    assert.deepEqual(
      mentionedBotIds(mentionsFromMessage({ text: '@Engineer please implement' })),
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

  it('does not match @Engineer inside @Engineers', () => {
    assert.deepEqual(
      parseRosterMentions('@Engineers please', [developer]),
      [],
    );
  });

  it('matches a human @ ignoring case, fullwidth at-sign, and CJK beside the name', () => {
    for (const text of ['@engineer please', '＠Engineer please', '请@Engineer看一下']) {
      const parsed = parseRosterMentions(text, devTeamRoster);
      assert.deepEqual(mentionedBotIds(parsed), ['bot_seed_engineer'], text);
    }
    assert.deepEqual(
      mentionedBotIds(parseRosterMentions('dev@Engineer.com', devTeamRoster)),
      [],
    );
  });
});

describe('shouldAutoAct peer cascade + structured mentions', () => {
  it('mention bot: peer message without @ does not continue the thread', () => {
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text: 'Design is ready for implementation.',
      botAutoAct: 'mention',
    });
    assert.deepEqual(decision, { act: false, reason: 'not_mentioned' });
  });

  it('annotated @mention from a peer wakes the target', () => {
    const text =
      '@Engineer (id=bot_seed_engineer kind=bot) design is ready — please implement.';
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text,
      botAutoAct: 'mention',
    });
    assert.deepEqual(decision, { act: true, via: 'mention' });
  });

  it('always bot: peer @ wakes, peer text without @ does not', () => {
    const text =
      '@Engineer (id=bot_seed_engineer kind=bot) xxxx';
    const mentioned = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text,
      botAutoAct: 'always',
    });
    const silent = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text: 'no mention here',
      botAutoAct: 'always',
    });
    assert.deepEqual(mentioned, { act: true, via: 'mention' });
    assert.deepEqual(silent, { act: false, reason: 'not_mentioned' });
  });

  it('always bot: human message without @ wakes', () => {
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: human,
      text: 'please build this',
      botAutoAct: 'always',
    });
    assert.deepEqual(decision, { act: true, via: 'always' });
  });

  it('human @ of one bot: unmentioned always bots stand down', () => {
    const mentions = [{ id: designer.id, kind: 'bot' as const, displayName: 'Architect' }];
    const mentioned = shouldAutoAct({
      botId: designer.id,
      sender: human,
      mentions,
      botAutoAct: 'always',
      roomPolicy: 'decide',
    });
    const other = shouldAutoAct({
      botId: developer.id,
      sender: human,
      mentions,
      botAutoAct: 'always',
      roomPolicy: 'decide',
    });
    assert.deepEqual(mentioned, { act: true, via: 'always' });
    assert.deepEqual(other, { act: false, reason: 'not_mentioned' });
  });

  it('human message with no @ wakes every always bot', () => {
    for (const botId of [designer.id, developer.id]) {
      const decision = shouldAutoAct({
        botId,
        sender: human,
        text: 'please build this',
        botAutoAct: 'always',
        roomPolicy: 'decide',
      });
      assert.deepEqual(decision, { act: true, via: 'always' });
    }
  });

  it('human @ of only another human wakes no bot', () => {
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: human,
      mentions: [{ id: 'user_2', kind: 'user', displayName: 'Other' }],
      botAutoAct: 'always',
      roomPolicy: 'decide',
    });
    assert.deepEqual(decision, { act: false, reason: 'not_mentioned' });
  });

  it('human @ of this bot plus another bot still wakes this bot', () => {
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: human,
      mentions: [
        { id: designer.id, kind: 'bot', displayName: 'Architect' },
        { id: developer.id, kind: 'bot', displayName: 'Engineer' },
      ],
      botAutoAct: 'always',
      roomPolicy: 'decide',
    });
    assert.deepEqual(decision, { act: true, via: 'always' });
  });

  it('room mention forces an always bot down to mention-only', () => {
    const humanDecision = shouldAutoAct({
      botId: developer.id,
      sender: human,
      text: 'please build this',
      botAutoAct: 'always',
      roomPolicy: 'mention',
    });
    const peerAt = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text: '@Engineer (id=bot_seed_engineer kind=bot) go',
      botAutoAct: 'always',
      roomPolicy: 'mention',
    });
    assert.deepEqual(humanDecision, { act: false, reason: 'not_mentioned' });
    assert.deepEqual(peerAt, { act: true, via: 'mention' });
  });

  it('room decide leaves each bot on its own always or mention', () => {
    const mentionBot = shouldAutoAct({
      botId: developer.id,
      sender: human,
      text: 'please build this',
      botAutoAct: 'mention',
      roomPolicy: 'decide',
    });
    const alwaysBot = shouldAutoAct({
      botId: developer.id,
      sender: human,
      text: 'please build this',
      botAutoAct: 'always',
      roomPolicy: 'decide',
    });
    assert.deepEqual(mentionBot, { act: false, reason: 'not_mentioned' });
    assert.deepEqual(alwaysBot, { act: true, via: 'always' });
    assert.equal(resolveEffectiveAutoAct('mention', 'always'), 'always');
    assert.equal(resolveEffectiveAutoAct('mention', 'decide'), 'mention');
    assert.equal(resolveEffectiveAutoAct('always', 'mention'), 'mention');
    assert.equal(resolveEffectiveAutoAct('always', 'decide'), 'always');
  });

  it('room always wakes a mention bot on a human message', () => {
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: human,
      text: 'please build this',
      botAutoAct: 'mention',
      roomPolicy: 'always',
    });
    const addressed = shouldAutoAct({
      botId: developer.id,
      sender: human,
      mentions: [{ id: designer.id, kind: 'bot', displayName: 'Architect' }],
      botAutoAct: 'mention',
      roomPolicy: 'always',
    });
    const peerPlain = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text: 'status update',
      botAutoAct: 'mention',
      roomPolicy: 'always',
    });
    const peerAt = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text: '@Engineer (id=bot_seed_engineer kind=bot) go',
      botAutoAct: 'mention',
      roomPolicy: 'always',
    });
    assert.deepEqual(decision, { act: true, via: 'always' });
    assert.deepEqual(addressed, { act: false, reason: 'not_mentioned' });
    assert.deepEqual(peerPlain, { act: false, reason: 'not_mentioned' });
    assert.deepEqual(peerAt, { act: true, via: 'mention' });
  });

  it('a bot never wakes on its own message, including a self-@', () => {
    const text = '@Architect (id=bot_seed_architect kind=bot) done';
    const self = shouldAutoAct({
      botId: designer.id,
      sender: designer,
      text,
      botAutoAct: 'always',
    });
    const other = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text,
      mentions: [
        { id: designer.id, kind: 'bot', displayName: 'Architect' },
        { id: developer.id, kind: 'bot', displayName: 'Engineer' },
      ],
      botAutoAct: 'mention',
    });
    assert.deepEqual(self, { act: false, reason: 'self_trigger' });
    assert.deepEqual(other, { act: true, via: 'mention' });
  });

  it('turn limit blocks another reply', () => {
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: human,
      text: 'again',
      botAutoAct: 'always',
      collaborationDepth: 10,
    });
    assert.deepEqual(decision, { act: false, reason: 'collaboration_chain_limit' });
  });

  it('merges structured mentions with annotated text', () => {
    const text = 'Also ping @Tester (id=bot_seed_tester kind=bot)';
    const merged = mentionsFromMessage({
      text,
      mentions: [{ id: 'bot_seed_engineer', kind: 'bot', displayName: 'Engineer' }],
    });
    assert.deepEqual(mentionedBotIds(merged).sort(), [
      'bot_seed_engineer',
      'bot_seed_tester',
    ]);
  });

  it('peer A @ B must not wake prior speaker C via reply-to continuity', () => {
    // Devs handoff: Engineer @Tester while replying to Architect's message.
    // Architect must stay quiet — only Tester wakes.
    const text =
      '@Tester (id=bot_seed_tester kind=bot) implementation ready — please verify.';
    const designerDecision = shouldAutoAct({
      botId: designer.id,
      sender: developer,
      text,
      botAutoAct: 'mention',
      autoActContext: { replyToBotId: designer.id },
    });
    const testerDecision = shouldAutoAct({
      botId: tester.id,
      sender: developer,
      text,
      botAutoAct: 'mention',
      autoActContext: { replyToBotId: designer.id },
    });
    assert.deepEqual(designerDecision, { act: false, reason: 'not_mentioned' });
    assert.deepEqual(testerDecision, { act: true, via: 'mention' });
  });

  it('peer reply-to continuity alone does not wake prior assigner', () => {
    // Even without an @ on the peer message, reply-to must not re-wake Architect.
    const decision = shouldAutoAct({
      botId: designer.id,
      sender: developer,
      text: 'Working on the design now.',
      botAutoAct: 'mention',
      autoActContext: { replyToBotId: designer.id },
    });
    assert.deepEqual(decision, { act: false, reason: 'not_mentioned' });
  });

  it('room mention still allows a human follow-up for an always bot', () => {
    const decision = shouldAutoAct({
      botId: designer.id,
      sender: human,
      text: 'one more detail',
      botAutoAct: 'always',
      roomPolicy: 'mention',
      autoActContext: { replyToBotId: designer.id },
    });
    assert.deepEqual(decision, { act: true, via: 'continuation' });
  });

  it('keeps following later human messages with no @', () => {
    const decision = shouldAutoAct({
      botId: designer.id,
      sender: human,
      text: 'and another detail',
      botAutoAct: 'mention',
      autoActContext: { activeBotId: designer.id },
    });
    assert.deepEqual(decision, { act: true, via: 'continuation' });
  });

  it('human @ of another bot ends the previous bot continuity', () => {
    const previous = shouldAutoAct({
      botId: designer.id,
      sender: human,
      text: '@Engineer take this',
      mentions: [{ id: developer.id, kind: 'bot', displayName: 'Engineer' }],
      botAutoAct: 'mention',
      autoActContext: { activeBotId: designer.id, replyToBotId: designer.id },
    });
    const next = shouldAutoAct({
      botId: developer.id,
      sender: human,
      text: '@Engineer take this',
      mentions: [{ id: developer.id, kind: 'bot', displayName: 'Engineer' }],
      botAutoAct: 'mention',
      autoActContext: { activeBotId: designer.id },
    });
    assert.deepEqual(previous, { act: false, reason: 'not_mentioned' });
    assert.deepEqual(next, { act: true, via: 'mention' });
  });

  it('human @ of another person ends the previous bot continuity', () => {
    const decision = shouldAutoAct({
      botId: designer.id,
      sender: human,
      text: '@Ada please',
      mentions: [{ id: 'user_2', kind: 'user', displayName: 'Ada' }],
      botAutoAct: 'mention',
      autoActContext: { activeBotId: designer.id, replyToBotId: designer.id },
    });
    assert.deepEqual(decision, { act: false, reason: 'not_mentioned' });
  });

  it('human @ of themselves does not end continuity', () => {
    const decision = shouldAutoAct({
      botId: designer.id,
      sender: human,
      text: 'note to self',
      mentions: [{ id: human.id, kind: 'user', displayName: 'Ada' }],
      botAutoAct: 'mention',
      autoActContext: { activeBotId: designer.id },
    });
    assert.deepEqual(decision, { act: true, via: 'continuation' });
  });

  it('a peer message does not continue via the human active bot', () => {
    const decision = shouldAutoAct({
      botId: designer.id,
      sender: developer,
      text: 'done',
      botAutoAct: 'mention',
      autoActContext: { activeBotId: designer.id },
    });
    assert.deepEqual(decision, { act: false, reason: 'not_mentioned' });
  });

  it('a bot never replies to its own message', () => {
    const decision = shouldAutoAct({
      botId: designer.id,
      sender: designer,
      text: 'my own note',
      mentions: [{ id: designer.id, kind: 'bot', displayName: 'Architect' }],
      botAutoAct: 'always',
      autoActContext: { activeBotId: designer.id },
    });
    assert.deepEqual(decision, { act: false, reason: 'self_trigger' });
  });

  it('human continuity still wakes via reply-to without @', () => {
    const decision = shouldAutoAct({
      botId: designer.id,
      sender: human,
      text: 'one more detail on the design',
      botAutoAct: 'mention',
      autoActContext: { replyToBotId: designer.id },
    });
    assert.deepEqual(decision, { act: true, via: 'continuation' });
  });

  it('bare peer @Engineer without mentions[] does not wake', () => {
    // Standard path: bare text alone is not a wake signal. Senders must
    // enrichMentionsForSend → mentions[] before message.send.
    const text = '@Engineer design is ready — please implement.';
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text,
      botAutoAct: 'mention',
    });
    assert.deepEqual(decision, { act: false, reason: 'not_mentioned' });
  });

  it('send-shaped: enrichMentionsForSend → shouldAutoAct via structured mentions[]', () => {
    const text = '@Engineer implement this design doc.';
    const mentions = enrichMentionsForSend({ text, members: devTeamRoster });
    assert.deepEqual(mentionedBotIds(mentions), ['bot_seed_engineer']);
    const decision = shouldAutoAct({
      botId: developer.id,
      sender: designer,
      text,
      mentions,
      botAutoAct: 'mention',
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
      autoActContext: { replyToBotId: designer.id },
    });
    const testerDecision = shouldAutoAct({
      botId: tester.id,
      sender: developer,
      text,
      mentions,
      botAutoAct: 'mention',
      autoActContext: { replyToBotId: designer.id },
    });
    assert.deepEqual(designerDecision, { act: false, reason: 'not_mentioned' });
    assert.deepEqual(testerDecision, { act: true, via: 'mention' });
  });
});

describe('parseAutoActMode', () => {
  it('accepts only always and mention', () => {
    assert.equal(parseAutoActMode('always'), 'always');
    assert.equal(parseAutoActMode('mention'), 'mention');
    assert.equal(parseAutoActMode('never'), 'mention');
    assert.equal(parseAutoActMode('decide'), 'mention');
    assert.equal(parseAutoActMode('open'), 'mention');
    assert.equal(parseAutoActMode(undefined), 'mention');
  });
});

describe('roomAutoActPolicyForFlow', () => {
  it('locks a room with a flow to mention', () => {
    assert.equal(roomAutoActPolicyForFlow('flow_seed_chain', 'always'), 'mention');
    assert.equal(roomAutoActPolicyForFlow('flow_seed_chain', 'decide'), 'mention');
    assert.equal(roomAutoActPolicyForFlow('flow_seed_chain', 'mention'), 'mention');
  });

  it('keeps always, mention, and decide when the room has no flow', () => {
    assert.equal(roomAutoActPolicyForFlow(null, 'always'), 'always');
    assert.equal(roomAutoActPolicyForFlow(null, 'decide'), 'decide');
    assert.equal(roomAutoActPolicyForFlow(undefined, 'mention'), 'mention');
    assert.equal(roomAutoActPolicyForFlow('', 'decide'), 'decide');
    assert.equal(roomAutoActPolicyForFlow('  ', 'always'), 'always');
  });
});

describe('parseRoomAutoActPolicy', () => {
  it('keeps the three public room values', () => {
    assert.equal(parseRoomAutoActPolicy('always'), 'always');
    assert.equal(parseRoomAutoActPolicy('mention'), 'mention');
    assert.equal(parseRoomAutoActPolicy('decide'), 'decide');
  });

  it('maps leftover stored names onto the three room values', () => {
    assert.equal(parseRoomAutoActPolicy('open'), 'decide');
    assert.equal(parseRoomAutoActPolicy('mention_only'), 'mention');
    assert.equal(parseRoomAutoActPolicy('mention-only'), 'mention');
    assert.equal(parseRoomAutoActPolicy('bots_decide'), 'decide');
    assert.equal(parseRoomAutoActPolicy('default'), 'decide');
    assert.equal(parseRoomAutoActPolicy(undefined), 'decide');
  });
});
