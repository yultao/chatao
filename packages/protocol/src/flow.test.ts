/**
 * Room flow graphs (fan-out, join, edges back). Run: npm test -w @chatao/protocol
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyGraphFlow,
  CHAIN_FLOW_GRAPH,
  COLLECT_FLOW_GRAPH,
  HUMAN_NODE_ID,
  parseStoredFlowGraph,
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

describe('validateFlowGraph', () => {
  it('accepts fan-out, join, and an edge back', () => {
    const graph = validateFlowGraph({
      nodes: [
        { id: HUMAN_NODE_ID, kind: 'human' },
        { id: 'a', kind: 'bot', join: 'all' },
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
    assert.equal(graph.graph.nodes.find((node) => node.id === 'a')?.join, 'all');
    assert.equal(graph.graph.nodes.find((node) => node.id === 'b')?.join, undefined);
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

  it('rejects join on the human node and unknown join values', () => {
    assert.equal(
      validateFlowGraph({
        nodes: [{ id: HUMAN_NODE_ID, kind: 'human', join: 'all' }],
        edges: [],
      }).ok,
      false,
    );
    assert.equal(
      validateFlowGraph({
        nodes: [{ id: 'a', kind: 'bot', join: 'any' }],
        edges: [],
      }).ok,
      false,
    );
  });

  it('treats blank and invalid stored JSON as an empty graph', () => {
    assert.deepEqual(parseStoredFlowGraph(null), { nodes: [], edges: [] });
    assert.deepEqual(parseStoredFlowGraph(''), { nodes: [], edges: [] });
    assert.deepEqual(parseStoredFlowGraph('nope'), { nodes: [], edges: [] });
    assert.deepEqual(parseStoredFlowGraph('{"nodes":1}'), { nodes: [], edges: [] });
  });

  it('round-trips the seeded Chain and Collect graphs', () => {
    assert.deepEqual(
      parseStoredFlowGraph(JSON.stringify(CHAIN_FLOW_GRAPH)),
      CHAIN_FLOW_GRAPH,
    );
    assert.deepEqual(
      parseStoredFlowGraph(JSON.stringify(COLLECT_FLOW_GRAPH)),
      COLLECT_FLOW_GRAPH,
    );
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

  it('without join, edges back react to each sender (OR merge)', () => {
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

describe('Chain graph', () => {
  const graph = CHAIN_FLOW_GRAPH;

  it('leaves mentions unchanged when the sender is not on the graph', () => {
    const text = 'Ask @Compose (id=bot_seed_compose kind=bot)';
    const mentions: MessageMention[] = [
      { id: compose.id, kind: 'bot', displayName: 'Compose' },
    ];
    const result = applyGraphFlow({
      sender: { id: 'bot_seed_designer', kind: 'bot' },
      graph,
      text,
      mentions,
      members,
    });
    assert.equal(result.applied, false);
    assert.equal(result.text, text);
    assert.deepEqual(botIds(result.mentions), [compose.id]);
  });

  it('leaves a human send unchanged (no human node)', () => {
    const text = '@Compose (id=bot_seed_compose kind=bot)';
    const result = applyGraphFlow({
      sender: human,
      graph,
      text,
      mentions: [{ id: compose.id, kind: 'bot', displayName: 'Compose' }],
      members,
    });
    assert.equal(result.applied, false);
    assert.equal(result.text, text);
  });

  it('rewrites along Brief → Outline whatever the model mentioned', () => {
    const text =
      'Brief is ready. @Compose (id=bot_seed_compose kind=bot) and @G (id=user_1 kind=user)';
    const result = applyGraphFlow({
      sender: brief,
      graph,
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
    assert.doesNotMatch(result.text, /bot_seed_polish/);
    assert.doesNotMatch(result.text, /kind=user/);
    const roundTrip = mentionsFromMessage({ text: result.text, mentions: result.mentions });
    assert.deepEqual(mentionedBotIds(roundTrip), [outline.id]);
    assert.equal(roundTrip.length, 1);
  });

  it('still names the next bot when the model mentioned nobody', () => {
    const result = applyGraphFlow({
      sender: outline,
      graph,
      text: 'Sections: one, two.',
      mentions: [],
      members,
    });
    assert.deepEqual(botIds(result.mentions), [compose.id]);
    assert.match(result.text, /^Sections: one, two\.\n\n@Compose \(id=bot_seed_compose kind=bot\)$/);
  });

  it('clears peer mentions on Polish and keeps a user mention', () => {
    const text = 'Final. @Brief (id=bot_seed_brief kind=bot) @G (id=user_1 kind=user)';
    const result = applyGraphFlow({
      sender: polish,
      graph,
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
});

describe('Collect graph (join)', () => {
  // human → Dispatcher → Survey / Researcher → Reviewer → human.
  // Only Reviewer joins. Bot ids are the historical seed ids.
  const graph = COLLECT_FLOW_GRAPH;
  const dispatcher = { id: 'bot_seed_dispatch', kind: 'bot', displayName: 'Dispatcher' };
  const survey = { id: 'bot_seed_survey', kind: 'bot', displayName: 'Survey' };
  const researcher = { id: 'bot_seed_researcher', kind: 'bot', displayName: 'Researcher' };
  const reviewer = { id: 'bot_seed_review', kind: 'bot', displayName: 'Reviewer' };
  const roster = [dispatcher, survey, researcher, reviewer, human];

  it('routes a human send to Dispatcher whatever the human mentioned', () => {
    const text = 'Population of Bellevue? @Survey (id=bot_seed_survey kind=bot)';
    const result = applyGraphFlow({
      sender: human,
      graph,
      text,
      mentions: mentionsFromMessage({ text }),
      members: roster,
      priorMessages: [],
    });
    assert.equal(result.applied, true);
    assert.deepEqual(botIds(result.mentions), [dispatcher.id]);
    assert.doesNotMatch(result.text, /bot_seed_survey/);
  });

  it('fans out along the edges whatever the model mentioned', () => {
    for (const text of [
      'Survey: scope. Researcher: evidence.',
      'Only @Survey (id=bot_seed_survey kind=bot)',
      'Ask @Survey and @Reviewer',
    ]) {
      const result = applyGraphFlow({
        sender: dispatcher,
        graph,
        text,
        mentions: mentionsFromMessage({ text }),
        members: roster,
        priorMessages: [],
      });
      assert.equal(result.applied, true);
      assert.deepEqual(botIds(result.mentions), [survey.id, researcher.id]);
    }
  });

  it('wakes nobody on the first worker, Reviewer on the second, then human', () => {
    const prior: FlowTranscriptMessage[] = [];
    const send = (
      sender: { id: string; kind: string; displayName?: string },
      text: string,
    ) => {
      const result = applyGraphFlow({
        sender,
        graph,
        text,
        mentions: mentionsFromMessage({ text }),
        members: roster,
        priorMessages: prior,
      });
      prior.push(stored(sender, result.text, result.mentions));
      return result;
    };

    const ask = send(human, 'Population of Bellevue?');
    assert.deepEqual(botIds(ask.mentions), [dispatcher.id]);

    const fanOut = send(dispatcher, 'Survey: scope. Researcher: evidence.');
    assert.deepEqual(botIds(fanOut.mentions), [survey.id, researcher.id]);

    const early = send(
      survey,
      'Scope matters @Researcher (id=bot_seed_researcher kind=bot) @Reviewer (id=bot_seed_review kind=bot)',
    );
    assert.equal(early.applied, true);
    assert.deepEqual(botIds(early.mentions), []);
    assert.doesNotMatch(early.text, /kind=bot/);

    // Duplicate worker reply in the same round still wakes nobody.
    const again = send(survey, 'More scope @Reviewer (id=bot_seed_review kind=bot)');
    assert.deepEqual(botIds(again.mentions), []);

    const last = send(researcher, 'About 140,000 in the city. @Survey (id=bot_seed_survey kind=bot)');
    assert.equal(last.applied, true);
    assert.deepEqual(botIds(last.mentions), [reviewer.id]);
    assert.match(last.text, /@Reviewer \(id=bot_seed_review kind=bot\)/);
    assert.doesNotMatch(last.text, /bot_seed_survey/);

    // A further worker reply before Reviewer speaks does not re-wake it.
    const extra = send(researcher, 'Again @Reviewer (id=bot_seed_review kind=bot)');
    assert.deepEqual(botIds(extra.mentions), []);

    const summary = send(
      reviewer,
      'Bellevue is about 140,000 in the city. @Survey (id=bot_seed_survey kind=bot) @Researcher (id=bot_seed_researcher kind=bot)',
    );
    assert.equal(summary.applied, true);
    assert.deepEqual(botIds(summary.mentions), []);
    assert.deepEqual(
      summary.mentions.map((mention) => mention.id),
      [human.id],
    );
    assert.equal(summary.mentions[0]?.kind, 'user');
    assert.doesNotMatch(summary.text, /kind=bot/);

    // Next round starts clean: human routes to Dispatcher again, and
    // the first worker reply wakes nobody.
    const nextAsk = send(human, 'What about Redmond?');
    assert.deepEqual(botIds(nextAsk.mentions), [dispatcher.id]);
    send(dispatcher, 'Survey: scope. Researcher: evidence.');
    const nextEarly = send(researcher, 'Evidence first this time.');
    assert.deepEqual(botIds(nextEarly.mentions), []);
    const nextLast = send(survey, 'Scope second this time.');
    assert.deepEqual(botIds(nextLast.mentions), [reviewer.id]);
  });

  it('leaves an outsider bot unchanged', () => {
    const outsider = applyGraphFlow({
      sender: { id: 'bot_seed_brief', kind: 'bot' },
      graph,
      text: '@Survey (id=bot_seed_survey kind=bot)',
      mentions: [{ id: survey.id, kind: 'bot' }],
      members: roster,
      priorMessages: [],
    });
    assert.equal(outsider.applied, false);
    assert.deepEqual(botIds(outsider.mentions), [survey.id]);
  });
});

describe('join aggregator separate from dispatcher', () => {
  // human→a, a→b, a→c, a→d, b→e, c→e, d→e, e→human; e aggregates.
  const graph: FlowGraph = {
    nodes: [
      { id: HUMAN_NODE_ID, kind: 'human' },
      { id: 'bot_a', kind: 'bot' },
      { id: 'bot_b', kind: 'bot' },
      { id: 'bot_c', kind: 'bot' },
      { id: 'bot_d', kind: 'bot' },
      { id: 'bot_e', kind: 'bot', join: 'all' },
    ],
    edges: [
      { from: HUMAN_NODE_ID, to: 'bot_a' },
      { from: 'bot_a', to: 'bot_b' },
      { from: 'bot_a', to: 'bot_c' },
      { from: 'bot_a', to: 'bot_d' },
      { from: 'bot_b', to: 'bot_e' },
      { from: 'bot_c', to: 'bot_e' },
      { from: 'bot_d', to: 'bot_e' },
      { from: 'bot_e', to: HUMAN_NODE_ID },
    ],
  };
  const roster = [
    { id: 'bot_a', kind: 'bot', displayName: 'A' },
    { id: 'bot_b', kind: 'bot', displayName: 'B' },
    { id: 'bot_c', kind: 'bot', displayName: 'C' },
    { id: 'bot_d', kind: 'bot', displayName: 'D' },
    { id: 'bot_e', kind: 'bot', displayName: 'E' },
    human,
  ];
  const bot = (id: string) => ({ id, kind: 'bot' });

  it('waits for b, c, and d, wakes e once, and e reports to the human', () => {
    const prior: FlowTranscriptMessage[] = [];
    const send = (
      sender: { id: string; kind: string },
      text: string,
    ) => {
      const result = applyGraphFlow({
        sender,
        graph,
        text,
        mentions: mentionsFromMessage({ text }),
        members: roster,
        priorMessages: prior,
      });
      prior.push(stored(sender, result.text, result.mentions));
      return result;
    };

    assert.deepEqual(botIds(send(human, 'Start').mentions), ['bot_a']);
    assert.deepEqual(botIds(send(bot('bot_a'), 'Plan').mentions), [
      'bot_b',
      'bot_c',
      'bot_d',
    ]);
    // b and c wake nobody; their words are untouched.
    const fromB = send(bot('bot_b'), 'Result from B');
    assert.deepEqual(botIds(fromB.mentions), []);
    assert.equal(fromB.text, 'Result from B');
    assert.deepEqual(botIds(send(bot('bot_c'), 'Result from C').mentions), []);
    // d completes the join and mentions e.
    assert.deepEqual(botIds(send(bot('bot_d'), 'Result from D').mentions), ['bot_e']);
    // e aggregates and mentions the human, not the workers.
    const fromE = send(bot('bot_e'), 'Aggregate');
    assert.deepEqual(botIds(fromE.mentions), []);
    assert.deepEqual(
      fromE.mentions.map((mention) => `${mention.kind}:${mention.id}`),
      [`user:${human.id}`],
    );

    // A second round behaves the same.
    assert.deepEqual(botIds(send(human, 'Again').mentions), ['bot_a']);
    assert.deepEqual(botIds(send(bot('bot_a'), 'Plan 2').mentions), [
      'bot_b',
      'bot_c',
      'bot_d',
    ]);
    assert.deepEqual(botIds(send(bot('bot_d'), 'D first this time').mentions), []);
    assert.deepEqual(botIds(send(bot('bot_b'), 'B').mentions), []);
    assert.deepEqual(botIds(send(bot('bot_c'), 'C last').mentions), ['bot_e']);
  });

  it('a join with one incoming bot mentions it immediately', () => {
    const single: FlowGraph = {
      nodes: [
        { id: 'bot_b', kind: 'bot' },
        { id: 'bot_e', kind: 'bot', join: 'all' },
      ],
      edges: [{ from: 'bot_b', to: 'bot_e' }],
    };
    const result = applyGraphFlow({
      sender: bot('bot_b'),
      graph: single,
      text: 'Done',
      members: roster,
      priorMessages: [],
    });
    assert.deepEqual(botIds(result.mentions), ['bot_e']);
  });

  it('a human sender is not gated by the join barrier', () => {
    const withHumanEdge: FlowGraph = {
      nodes: [
        { id: HUMAN_NODE_ID, kind: 'human' },
        { id: 'bot_b', kind: 'bot' },
        { id: 'bot_e', kind: 'bot', join: 'all' },
      ],
      edges: [
        { from: HUMAN_NODE_ID, to: 'bot_e' },
        { from: 'bot_b', to: 'bot_e' },
      ],
    };
    const result = applyGraphFlow({
      sender: human,
      graph: withHumanEdge,
      text: 'Aggregate now',
      members: roster,
      priorMessages: [],
    });
    assert.deepEqual(botIds(result.mentions), ['bot_e']);
  });

  it('summary addresses non-source targets (human) and skips the workers', () => {
    const dispatchHuman: FlowGraph = {
      nodes: [
        { id: HUMAN_NODE_ID, kind: 'human' },
        { id: 'bot_dispatch', kind: 'bot', join: 'all' },
        { id: 'bot_survey', kind: 'bot' },
        { id: 'bot_review', kind: 'bot' },
      ],
      edges: [
        { from: 'bot_dispatch', to: 'bot_survey' },
        { from: 'bot_dispatch', to: 'bot_review' },
        { from: 'bot_dispatch', to: HUMAN_NODE_ID },
        { from: 'bot_survey', to: 'bot_dispatch' },
        { from: 'bot_review', to: 'bot_dispatch' },
      ],
    };
    const prior: FlowTranscriptMessage[] = [
      stored(bot('bot_dispatch'), 'Check'),
      stored(bot('bot_survey'), 'Facts'),
      stored(bot('bot_review'), 'Risks'),
    ];
    const summary = applyGraphFlow({
      sender: bot('bot_dispatch'),
      graph: dispatchHuman,
      text: 'Summary',
      members: [
        { id: 'bot_dispatch', kind: 'bot', displayName: 'Dispatch' },
        { id: 'bot_survey', kind: 'bot', displayName: 'Survey' },
        { id: 'bot_review', kind: 'bot', displayName: 'Review' },
        human,
      ],
      priorMessages: prior,
    });
    assert.deepEqual(botIds(summary.mentions), []);
    assert.deepEqual(
      summary.mentions.map((mention) => `${mention.kind}:${mention.id}`),
      [`user:${human.id}`],
    );
  });
});
