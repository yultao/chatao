/**
 * Room flow graphs (fan-out, join, edges back). Run: npm test -w @chatao/protocol
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyChainFlow,
  applyCollectFlow,
  applyGraphFlow,
  CHAIN_BOT_IDS,
  HUMAN_NODE_ID,
  isCodeDefinedFlow,
  parseStoredFlowGraph,
  runFlow,
  validateFlowGraph,
  type FlowGraph,
  type FlowTranscriptMessage,
} from './flow.js';
import { mentionedBotIds, mentionsFromMessage, type MessageMention } from './mentions.js';

const brief = { id: 'bot_seed_brief', kind: 'bot', displayName: 'Brief' };
const outline = { id: 'bot_seed_outline', kind: 'bot', displayName: 'Outline' };
const compose = { id: 'bot_seed_compose', kind: 'bot', displayName: 'Compose' };
const polish = { id: 'bot_seed_polish', kind: 'bot', displayName: 'Polish' };
const human = { id: 'user_1', kind: 'user', displayName: 'G' };

const members = [brief, outline, compose, polish, human];

function botIds(mentions: readonly MessageMention[]): string[] {
  return mentionedBotIds(mentions);
}

describe('validateFlowGraph', () => {
  it('accepts fan-out, join, and an edge back', () => {
    const graph = validateFlowGraph({
      nodes: [
        { id: HUMAN_NODE_ID, kind: 'human' },
        { id: 'a', kind: 'bot' },
        { id: 'b', kind: 'bot' },
        { id: 'c', kind: 'bot' },
      ],
      edges: [
        { from: HUMAN_NODE_ID, to: 'a' },
        { from: 'a', to: 'b' },
        { from: 'a', to: 'c' },
        { from: 'b', to: 'a' },
        { from: 'c', to: 'a' },
        { from: 'a', to: HUMAN_NODE_ID },
      ],
    });
    assert.equal(graph.ok, true);
    if (!graph.ok) return;
    assert.equal(graph.graph.edges.length, 6);
  });

  it('rejects a second human, a self-edge, and a duplicate edge', () => {
    assert.equal(
      validateFlowGraph({
        nodes: [
          { id: HUMAN_NODE_ID, kind: 'human' },
          { id: 'person', kind: 'human' },
        ],
        edges: [],
      }).ok,
      false,
    );
    assert.equal(
      validateFlowGraph({
        nodes: [{ id: 'a', kind: 'bot' }],
        edges: [{ from: 'a', to: 'a' }],
      }).ok,
      false,
    );
    const duplicate = validateFlowGraph({
      nodes: [
        { id: 'a', kind: 'bot' },
        { id: 'b', kind: 'bot' },
      ],
      edges: [
        { from: 'a', to: 'b' },
        { from: 'a', to: 'b' },
      ],
    });
    assert.equal(duplicate.ok, false);
  });

  it('treats blank and invalid stored JSON as an empty graph', () => {
    assert.deepEqual(parseStoredFlowGraph(null), { nodes: [], edges: [] });
    assert.deepEqual(parseStoredFlowGraph(''), { nodes: [], edges: [] });
    assert.deepEqual(parseStoredFlowGraph('nope'), { nodes: [], edges: [] });
    assert.deepEqual(parseStoredFlowGraph('{"nodes":1}'), { nodes: [], edges: [] });
  });
});

describe('applyGraphFlow', () => {
  it('leaves mentions unchanged when the graph is empty', () => {
    const text = '@Outline (id=bot_seed_outline kind=bot) go';
    const mentions: MessageMention[] = [
      { id: outline.id, kind: 'bot', displayName: 'Outline' },
    ];
    const result = applyGraphFlow({
      sender: brief,
      graph: { nodes: [], edges: [] },
      text,
      mentions,
      members,
    });
    assert.equal(result.applied, false);
    assert.equal(result.text, text);
    assert.deepEqual(result.mentions, mentions);
    assert.equal(applyGraphFlow({ sender: brief, text, mentions, members }).applied, false);
  });

  it('leaves mentions unchanged when the sender is not a Chain bot', () => {
    const text = 'Ask @Compose (id=bot_seed_compose kind=bot)';
    const mentions: MessageMention[] = [
      { id: compose.id, kind: 'bot', displayName: 'Compose' },
    ];
    const result = applyChainFlow({
      sender: { id: 'bot_seed_designer', kind: 'bot' },
      text,
      mentions,
      members,
    });
    assert.equal(result.applied, false);
    assert.equal(result.text, text);
    assert.deepEqual(botIds(result.mentions), [compose.id]);
  });

  it('leaves a human send unchanged', () => {
    const text = '@Compose (id=bot_seed_compose kind=bot)';
    const result = applyChainFlow({
      sender: human,
      text,
      mentions: [{ id: compose.id, kind: 'bot', displayName: 'Compose' }],
      members,
    });
    assert.equal(result.applied, false);
    assert.equal(result.text, text);
  });

  it('rewrites along Brief → Outline and ignores a stored graph', () => {
    const text =
      'Brief is ready. @Compose (id=bot_seed_compose kind=bot) and @G (id=user_1 kind=user)';
    const misleading: FlowGraph = {
      nodes: [
        { id: brief.id, kind: 'bot' },
        { id: polish.id, kind: 'bot' },
      ],
      edges: [{ from: brief.id, to: polish.id }],
    };
    const result = runFlow({
      impl: 'chain',
      graph: misleading,
      sender: brief,
      text,
      mentions: mentionsFromMessage({ text }),
      members,
    });
    assert.deepEqual([...CHAIN_BOT_IDS], [
      brief.id,
      outline.id,
      compose.id,
      polish.id,
    ]);
    assert.equal(result.applied, true);
    assert.deepEqual(botIds(result.mentions), [outline.id]);
    assert.equal(result.mentions.length, 1);
    assert.equal(result.mentions[0]?.kind, 'bot');
    assert.equal(result.mentions[0]?.displayName, 'Outline');
    assert.match(result.text, /@Outline \(id=bot_seed_outline kind=bot\)/);
    assert.doesNotMatch(result.text, /bot_seed_compose/);
    assert.doesNotMatch(result.text, /bot_seed_polish/);
    assert.doesNotMatch(result.text, /kind=user/);
    const roundTrip = mentionsFromMessage({ text: result.text, mentions: result.mentions });
    assert.deepEqual(mentionedBotIds(roundTrip), [outline.id]);
    assert.equal(roundTrip.length, 1);
  });

  it('still names the next bot when the model mentioned nobody', () => {
    const result = applyChainFlow({
      sender: outline,
      text: 'Sections: one, two.',
      mentions: [],
      members,
    });
    assert.deepEqual(botIds(result.mentions), [compose.id]);
    assert.match(result.text, /^Sections: one, two\.\n\n@Compose \(id=bot_seed_compose kind=bot\)$/);
  });

  it('clears peer mentions on Polish and keeps a user mention', () => {
    const text = 'Final. @Brief (id=bot_seed_brief kind=bot) @G (id=user_1 kind=user)';
    const result = applyChainFlow({
      sender: polish,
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
  });

  it('uses the bot id as the token when the display name has spaces', () => {
    const result = applyGraphFlow({
      sender: brief,
      graph: {
        nodes: [
          { id: brief.id, kind: 'bot' },
          { id: outline.id, kind: 'bot' },
        ],
        edges: [{ from: brief.id, to: outline.id }],
      },
      text: 'ready',
      members: [{ id: outline.id, kind: 'bot', displayName: 'Next Outline' }],
    });
    assert.equal(result.mentions[0]?.displayName, 'Next Outline');
    assert.match(result.text, /@bot_seed_outline \(id=bot_seed_outline kind=bot\)/);
    assert.deepEqual(mentionedBotIds(mentionsFromMessage(result)), [outline.id]);
  });

  it('plan, dispatch, stop: fan-out from a, and c and d stop', () => {
    const a = 'bot_a';
    const b = 'bot_b';
    const c = 'bot_c';
    const d = 'bot_d';
    const graph: FlowGraph = {
      nodes: [
        { id: HUMAN_NODE_ID, kind: 'human' },
        { id: a, kind: 'bot' },
        { id: b, kind: 'bot' },
        { id: c, kind: 'bot' },
        { id: d, kind: 'bot' },
      ],
      edges: [
        { from: HUMAN_NODE_ID, to: a },
        { from: a, to: b },
        { from: a, to: c },
        { from: b, to: d },
      ],
    };
    const roster = [
      { id: a, kind: 'bot', displayName: 'A' },
      { id: b, kind: 'bot', displayName: 'B' },
      { id: c, kind: 'bot', displayName: 'C' },
      { id: d, kind: 'bot', displayName: 'D' },
      human,
    ];
    const fromHuman = applyGraphFlow({
      sender: human,
      graph,
      text: 'Start @D (id=bot_d kind=bot)',
      mentions: mentionsFromMessage({ text: 'Start @D (id=bot_d kind=bot)' }),
      members: roster,
    });
    assert.deepEqual(botIds(fromHuman.mentions), [a]);

    const fromA = applyGraphFlow({
      sender: { id: a, kind: 'bot' },
      graph,
      text: 'Plan @D (id=bot_d kind=bot)',
      mentions: [],
      members: roster,
    });
    assert.deepEqual(botIds(fromA.mentions), [b, c]);
    assert.match(fromA.text, /@B \(id=bot_b kind=bot\) @C \(id=bot_c kind=bot\)/);

    const fromB = applyGraphFlow({
      sender: { id: b, kind: 'bot' },
      graph,
      text: 'Go',
      members: roster,
    });
    assert.deepEqual(botIds(fromB.mentions), [d]);

    const fromC = applyGraphFlow({
      sender: { id: c, kind: 'bot' },
      graph,
      text: 'Side @A (id=bot_a kind=bot) @G (id=user_1 kind=user)',
      mentions: mentionsFromMessage({
        text: 'Side @A (id=bot_a kind=bot) @G (id=user_1 kind=user)',
      }),
      members: roster,
    });
    assert.equal(fromC.applied, true);
    assert.deepEqual(botIds(fromC.mentions), []);
    assert.equal(fromC.mentions.some((mention) => mention.id === human.id), true);

    const fromD = applyGraphFlow({
      sender: { id: d, kind: 'bot' },
      graph,
      text: 'Done @A (id=bot_a kind=bot)',
      mentions: [{ id: a, kind: 'bot' }],
      members: roster,
    });
    assert.deepEqual(botIds(fromD.mentions), []);
  });

  it('plan, dispatch, collect: fan-out, edges back, and a human target', () => {
    const a = 'bot_a';
    const b = 'bot_b';
    const c = 'bot_c';
    const graph: FlowGraph = {
      nodes: [
        { id: HUMAN_NODE_ID, kind: 'human' },
        { id: a, kind: 'bot' },
        { id: b, kind: 'bot' },
        { id: c, kind: 'bot' },
      ],
      edges: [
        { from: HUMAN_NODE_ID, to: a },
        { from: a, to: b },
        { from: a, to: c },
        { from: b, to: a },
        { from: c, to: a },
        { from: a, to: HUMAN_NODE_ID },
      ],
    };
    const roster = [
      { id: a, kind: 'bot', displayName: 'A' },
      { id: b, kind: 'bot', displayName: 'B' },
      { id: c, kind: 'bot', displayName: 'C' },
      human,
    ];
    const fromB = applyGraphFlow({
      sender: { id: b, kind: 'bot' },
      graph,
      text: 'Part from B @C (id=bot_c kind=bot)',
      mentions: [{ id: c, kind: 'bot' }],
      members: roster,
    });
    assert.deepEqual(botIds(fromB.mentions), [a]);

    const fromC = applyGraphFlow({
      sender: { id: c, kind: 'bot' },
      graph,
      text: 'Part from C',
      members: roster,
    });
    assert.deepEqual(botIds(fromC.mentions), [a]);

    const fromA = applyGraphFlow({
      sender: { id: a, kind: 'bot' },
      graph,
      text: 'Collected @B (id=bot_b kind=bot) only',
      mentions: [{ id: b, kind: 'bot', displayName: 'B' }],
      members: roster,
    });
    assert.deepEqual(botIds(fromA.mentions), [b, c]);
    assert.deepEqual(
      fromA.mentions.map((mention) => `${mention.kind}:${mention.id}`),
      [`bot:${b}`, `bot:${c}`, `user:${human.id}`],
    );
    assert.match(fromA.text, /^Collected only\n\n@B \(id=bot_b kind=bot\) @C \(id=bot_c kind=bot\) @G \(id=user_1 kind=user\)$/);
  });
});

describe('applyCollectFlow', () => {
  const dispatch = { id: 'bot_seed_dispatch', kind: 'bot', displayName: 'Dispatch' };
  const survey = { id: 'bot_seed_survey', kind: 'bot', displayName: 'Survey' };
  const review = { id: 'bot_seed_review', kind: 'bot', displayName: 'Review' };
  const roster = [dispatch, survey, review, human];

  function stored(
    sender: { id: string; kind: string },
    text: string,
    mentions?: MessageMention[],
  ): FlowTranscriptMessage {
    return {
      sender,
      text,
      mentions: mentions ?? mentionsFromMessage({ text }),
    };
  }

  const fanOutText =
    'Please check @Survey (id=bot_seed_survey kind=bot) @Review (id=bot_seed_review kind=bot)';

  it('lets a dispatcher fan-out stand, including when no one has replied yet', () => {
    const result = applyCollectFlow({
      sender: dispatch,
      text: fanOutText,
      mentions: mentionsFromMessage({ text: fanOutText }),
      members: roster,
      priorMessages: [],
    });
    assert.equal(result.applied, false);
    assert.deepEqual(botIds(result.mentions), [survey.id, review.id]);
    assert.equal(isCodeDefinedFlow('collect'), true);
    assert.equal(isCodeDefinedFlow('chain'), true);
    assert.equal(isCodeDefinedFlow('graph'), false);
  });

  it('ignores bare @Name and a single bot mention', () => {
    const bare = applyCollectFlow({
      sender: dispatch,
      text: 'Ask @Survey and @Review',
      mentions: [],
      members: roster,
    });
    assert.equal(bare.applied, false);
    assert.deepEqual(botIds(bare.mentions), []);

    const one = 'Only @Survey (id=bot_seed_survey kind=bot)';
    const prior = [stored(dispatch, one)];
    const reply = applyCollectFlow({
      sender: survey,
      text: 'Done @Dispatch (id=bot_seed_dispatch kind=bot)',
      mentions: mentionsFromMessage({ text: 'Done @Dispatch (id=bot_seed_dispatch kind=bot)' }),
      members: roster,
      priorMessages: prior,
    });
    assert.equal(reply.applied, false);
    assert.deepEqual(botIds(reply.mentions), [dispatch.id]);
  });

  it('clears peers until the last named bot, then wakes the dispatcher, then clears the summary', () => {
    const prior: FlowTranscriptMessage[] = [stored(dispatch, fanOutText)];
    const early = applyCollectFlow({
      sender: survey,
      text: 'Facts @Review (id=bot_seed_review kind=bot) @Dispatch (id=bot_seed_dispatch kind=bot) @G (id=user_1 kind=user)',
      mentions: mentionsFromMessage({
        text: 'Facts @Review (id=bot_seed_review kind=bot) @Dispatch (id=bot_seed_dispatch kind=bot) @G (id=user_1 kind=user)',
      }),
      members: roster,
      priorMessages: prior,
    });
    assert.equal(early.applied, true);
    assert.deepEqual(botIds(early.mentions), []);
    assert.equal(early.mentions.some((mention) => mention.id === human.id), true);
    assert.doesNotMatch(early.text, /kind=bot/);

    prior.push(stored(survey, early.text, early.mentions));
    const again = applyCollectFlow({
      sender: survey,
      text: 'More @Dispatch (id=bot_seed_dispatch kind=bot)',
      mentions: [{ id: dispatch.id, kind: 'bot' }],
      members: roster,
      priorMessages: prior,
    });
    assert.deepEqual(botIds(again.mentions), []);

    const last = applyCollectFlow({
      sender: review,
      text: 'Risks @Survey (id=bot_seed_survey kind=bot) @G (id=user_1 kind=user)',
      mentions: mentionsFromMessage({
        text: 'Risks @Survey (id=bot_seed_survey kind=bot) @G (id=user_1 kind=user)',
      }),
      members: roster,
      priorMessages: prior,
    });
    assert.equal(last.applied, true);
    assert.deepEqual(botIds(last.mentions), [dispatch.id]);
    assert.equal(last.mentions.some((mention) => mention.kind === 'user' && mention.id === human.id), true);
    assert.match(last.text, /@Dispatch \(id=bot_seed_dispatch kind=bot\)/);
    assert.doesNotMatch(last.text, /bot_seed_survey/);

    prior.push(stored(review, last.text, last.mentions));
    const extra = applyCollectFlow({
      sender: review,
      text: 'Again @Dispatch (id=bot_seed_dispatch kind=bot)',
      mentions: [{ id: dispatch.id, kind: 'bot' }],
      members: roster,
      priorMessages: prior,
    });
    assert.deepEqual(botIds(extra.mentions), []);

    const summary = applyCollectFlow({
      sender: dispatch,
      text: 'Summary @Survey (id=bot_seed_survey kind=bot) @Review (id=bot_seed_review kind=bot)',
      mentions: mentionsFromMessage({
        text: 'Summary @Survey (id=bot_seed_survey kind=bot) @Review (id=bot_seed_review kind=bot)',
      }),
      members: roster,
      priorMessages: prior,
      graph: {
        nodes: [
          { id: dispatch.id, kind: 'bot' },
          { id: survey.id, kind: 'bot' },
        ],
        edges: [{ from: dispatch.id, to: survey.id }],
      },
    });
    assert.equal(summary.applied, true);
    assert.deepEqual(botIds(summary.mentions), []);
    assert.doesNotMatch(summary.text, /kind=bot/);

    prior.push(stored(dispatch, summary.text, summary.mentions));
    const next = runFlow({
      impl: 'collect',
      sender: dispatch,
      text: fanOutText,
      mentions: mentionsFromMessage({ text: fanOutText }),
      members: roster,
      priorMessages: prior,
    });
    assert.equal(next.applied, false);
    assert.deepEqual(botIds(next.mentions), [survey.id, review.id]);
  });

  it('leaves a human send and an outsider bot unchanged during an open fan-out', () => {
    const prior = [stored(dispatch, fanOutText)];
    const fromHuman = applyCollectFlow({
      sender: human,
      text: '@Review (id=bot_seed_review kind=bot)',
      mentions: [{ id: review.id, kind: 'bot' }],
      members: roster,
      priorMessages: prior,
    });
    assert.equal(fromHuman.applied, false);
    assert.deepEqual(botIds(fromHuman.mentions), [review.id]);

    const outsider = applyCollectFlow({
      sender: { id: 'bot_seed_brief', kind: 'bot' },
      text: '@Survey (id=bot_seed_survey kind=bot)',
      mentions: [{ id: survey.id, kind: 'bot' }],
      members: roster,
      priorMessages: prior,
    });
    assert.equal(outsider.applied, false);
    assert.deepEqual(botIds(outsider.mentions), [survey.id]);
  });

  it('does not treat the dispatcher mentioning itself as a second bot', () => {
    const text =
      '@Dispatch (id=bot_seed_dispatch kind=bot) @Survey (id=bot_seed_survey kind=bot)';
    const prior = [stored(dispatch, text)];
    const reply = applyCollectFlow({
      sender: survey,
      text: 'Only one peer @Dispatch (id=bot_seed_dispatch kind=bot)',
      mentions: [{ id: dispatch.id, kind: 'bot' }],
      members: roster,
      priorMessages: prior,
    });
    assert.equal(reply.applied, false);
    assert.deepEqual(botIds(reply.mentions), [dispatch.id]);
  });
});
