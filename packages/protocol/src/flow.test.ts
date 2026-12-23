/**
 * Room flow graphs (fan-out, join, edges back). Run: npm test -w @chatao/protocol
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyGraphFlow,
  evaluateDecisionExpression,
  parseDecisionExpression,
  CHAIN_FLOW_GRAPH,
  COLLECT_FLOW_GRAPH,
  CHECK_DECISION_NODE_ID,
  COLLECT_JOIN_NODE_ID,
  CHECK_FLOW_GRAPH,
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
const human = { id: 'user_1', kind: 'user', displayName: 'Ada' };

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

  it('accepts a system Joiner node and rejects malformed ones', () => {
    const bots = [
      { id: 'a', kind: 'bot' },
      { id: 'b', kind: 'bot' },
      { id: 'c', kind: 'bot' },
    ];
    const joinNode = { id: 'sys_join_1', kind: 'system', systemOp: 'join' };
    const ok = validateFlowGraph({
      nodes: [...bots, joinNode],
      edges: [
        { from: 'a', to: 'sys_join_1' },
        { from: 'b', to: 'sys_join_1' },
        { from: 'sys_join_1', to: 'c' },
      ],
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(
        ok.graph.nodes.find((node) => node.id === 'sys_join_1')?.systemOp,
        'join',
      );
    }
    const rejected: unknown[] = [
      // system node without systemOp / with unknown op
      { nodes: [...bots, { id: 'j', kind: 'system' }], edges: [] },
      { nodes: [...bots, { id: 'j', kind: 'system', systemOp: 'merge' }], edges: [] },
      // systemOp on a bot
      { nodes: [{ id: 'a', kind: 'bot', systemOp: 'join' }], edges: [] },
      // join / maxRounds on a system node
      { nodes: [...bots, { ...joinNode, join: 'all' }], edges: [] },
      { nodes: [...bots, { ...joinNode, maxRounds: 2 }], edges: [] },
      // only one inbound bot
      {
        nodes: [...bots, joinNode],
        edges: [
          { from: 'a', to: 'sys_join_1' },
          { from: 'sys_join_1', to: 'c' },
        ],
      },
      // human inbound
      {
        nodes: [...bots, { id: HUMAN_NODE_ID, kind: 'human' }, joinNode],
        edges: [
          { from: HUMAN_NODE_ID, to: 'sys_join_1' },
          { from: 'a', to: 'sys_join_1' },
          { from: 'sys_join_1', to: 'c' },
        ],
      },
      // two outbound edges
      {
        nodes: [...bots, joinNode],
        edges: [
          { from: 'a', to: 'sys_join_1' },
          { from: 'b', to: 'sys_join_1' },
          { from: 'sys_join_1', to: 'c' },
          { from: 'sys_join_1', to: 'a' },
        ],
      },
      // conditional outbound edge
      {
        nodes: [...bots, joinNode],
        edges: [
          { from: 'a', to: 'sys_join_1' },
          { from: 'b', to: 'sys_join_1' },
          { from: 'sys_join_1', to: 'c', condition: 'else' },
        ],
      },
      // outbound to another system node
      {
        nodes: [
          ...bots,
          joinNode,
          { id: 'sys_join_2', kind: 'system', systemOp: 'join' },
        ],
        edges: [
          { from: 'a', to: 'sys_join_1' },
          { from: 'b', to: 'sys_join_1' },
          { from: 'sys_join_1', to: 'sys_join_2' },
          { from: 'c', to: 'sys_join_2' },
          { from: 'a', to: 'sys_join_2' },
          { from: 'sys_join_2', to: 'c' },
        ],
      },
    ];
    for (const graph of rejected) {
      assert.equal(validateFlowGraph(graph).ok, false, JSON.stringify(graph));
    }
  });

  it('round-trips canvas positions and rejects non-finite ones', () => {
    const graph = validateFlowGraph({
      nodes: [
        { id: HUMAN_NODE_ID, kind: 'human', position: { x: 10, y: -20.5 } },
        { id: 'a', kind: 'bot', position: { x: 240, y: 0 } },
        { id: 'b', kind: 'bot' },
      ],
      edges: [{ from: HUMAN_NODE_ID, to: 'a' }],
    });
    assert.equal(graph.ok, true);
    if (!graph.ok) return;
    assert.deepEqual(graph.graph.nodes[0]?.position, { x: 10, y: -20.5 });
    assert.deepEqual(graph.graph.nodes[1]?.position, { x: 240, y: 0 });
    assert.equal(graph.graph.nodes[2]?.position, undefined);
    for (const position of [
      { x: Number.NaN, y: 0 },
      { x: 0, y: Number.POSITIVE_INFINITY },
      { x: '10', y: 0 },
      { x: 10 },
      'left',
    ]) {
      assert.equal(
        validateFlowGraph({
          nodes: [{ id: 'a', kind: 'bot', position }],
          edges: [],
        }).ok,
        false,
        JSON.stringify(position),
      );
    }
  });

  it('treats blank and invalid stored JSON as an empty graph', () => {
    assert.deepEqual(parseStoredFlowGraph(null), { nodes: [], edges: [] });
    assert.deepEqual(parseStoredFlowGraph(''), { nodes: [], edges: [] });
    assert.deepEqual(parseStoredFlowGraph('nope'), { nodes: [], edges: [] });
    assert.deepEqual(parseStoredFlowGraph('{"nodes":1}'), { nodes: [], edges: [] });
  });

  it('round-trips the seeded Chain, Collect, and Check graphs', () => {
    assert.deepEqual(
      parseStoredFlowGraph(JSON.stringify(CHAIN_FLOW_GRAPH)),
      CHAIN_FLOW_GRAPH,
    );
    assert.deepEqual(
      parseStoredFlowGraph(JSON.stringify(COLLECT_FLOW_GRAPH)),
      COLLECT_FLOW_GRAPH,
    );
    assert.deepEqual(
      parseStoredFlowGraph(JSON.stringify(CHECK_FLOW_GRAPH)),
      CHECK_FLOW_GRAPH,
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
      text: 'Side @A (id=bot_a kind=bot) @Ada (id=user_1 kind=user)',
      mentions: mentionsFromMessage({
        text: 'Side @A (id=bot_a kind=bot) @Ada (id=user_1 kind=user)',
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
    assert.match(fromA.text, /^Collected only\n\n@B \(id=bot_b kind=bot\) @C \(id=bot_c kind=bot\) @Ada \(id=user_1 kind=user\)$/);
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
      sender: { id: 'bot_seed_product', kind: 'bot' },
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
      'Brief is ready. @Compose (id=bot_seed_compose kind=bot) and @Ada (id=user_1 kind=user)';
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
    const text = 'Final. @Brief (id=bot_seed_brief kind=bot) @Ada (id=user_1 kind=user)';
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
    assert.match(result.text, /@Ada \(id=user_1 kind=user\)/);
  });
});

describe('Collect graph (system Joiner)', () => {
  // human → Dispatcher → Survey / Researcher → Joiner(system) → Reviewer → human.
  // Bot ids are the historical seed ids.
  const graph = COLLECT_FLOW_GRAPH;
  const dispatcher = { id: 'bot_seed_dispatcher', kind: 'bot', displayName: 'Dispatcher' };
  const survey = { id: 'bot_seed_survey', kind: 'bot', displayName: 'Survey' };
  const researcher = { id: 'bot_seed_researcher', kind: 'bot', displayName: 'Researcher' };
  const reviewer = { id: 'bot_seed_reviewer', kind: 'bot', displayName: 'Reviewer' };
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

  it('bundles both replies in a system message on the second worker', () => {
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
      if (result.systemMessage) {
        prior.push(
          stored(
            { id: result.systemMessage.senderId, kind: 'system' },
            result.systemMessage.text,
            result.systemMessage.mentions,
          ),
        );
      }
      return result;
    };

    const ask = send(human, 'Population of Bellevue?');
    assert.deepEqual(botIds(ask.mentions), [dispatcher.id]);

    const fanOut = send(dispatcher, 'Survey: scope. Researcher: evidence.');
    assert.deepEqual(botIds(fanOut.mentions), [survey.id, researcher.id]);

    const early = send(
      survey,
      'Scope matters @Researcher (id=bot_seed_researcher kind=bot) @Reviewer (id=bot_seed_reviewer kind=bot)',
    );
    assert.equal(early.applied, true);
    assert.deepEqual(botIds(early.mentions), []);
    assert.equal(early.systemMessage, undefined);
    assert.doesNotMatch(early.text, /kind=bot/);

    // Duplicate worker reply in the same round still wakes nobody.
    const again = send(survey, 'More scope @Reviewer (id=bot_seed_reviewer kind=bot)');
    assert.deepEqual(botIds(again.mentions), []);
    assert.equal(again.systemMessage, undefined);

    const last = send(researcher, 'About 140,000 in the city. @Survey (id=bot_seed_survey kind=bot)');
    assert.equal(last.applied, true);
    // The worker reply itself mentions nobody; the Joiner bundle does.
    assert.deepEqual(botIds(last.mentions), []);
    assert.doesNotMatch(last.text, /kind=bot/);
    assert.ok(last.systemMessage);
    assert.equal(last.systemMessage.senderId, COLLECT_JOIN_NODE_ID);
    assert.deepEqual(botIds(last.systemMessage.mentions), [reviewer.id]);
    assert.match(last.systemMessage.text, /^\[Joiner complete\] Collected 2 replies\./);
    assert.equal(last.systemMessage.displayName, 'Joiner');
    assert.match(last.systemMessage.text, /Human ask:\nPopulation of Bellevue\?/);
    // Inbound-edge order, latest reply per worker (the duplicate wins).
    assert.match(
      last.systemMessage.text,
      /--- Survey ---\nMore scope[\s\S]*--- Researcher ---\nAbout 140,000 in the city\./,
    );
    assert.match(
      last.systemMessage.text,
      /@Reviewer \(id=bot_seed_reviewer kind=bot\)$/,
    );

    // A further worker reply before Reviewer speaks does not refire.
    const extra = send(researcher, 'Again @Reviewer (id=bot_seed_reviewer kind=bot)');
    assert.deepEqual(botIds(extra.mentions), []);
    assert.equal(extra.systemMessage, undefined);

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
    assert.equal(nextEarly.systemMessage, undefined);
    const nextLast = send(survey, 'Scope second this time.');
    assert.deepEqual(botIds(nextLast.mentions), []);
    assert.ok(nextLast.systemMessage);
    assert.deepEqual(botIds(nextLast.systemMessage.mentions), [reviewer.id]);
    assert.match(nextLast.systemMessage.text, /Human ask:\nWhat about Redmond\?/);
    assert.doesNotMatch(nextLast.systemMessage.text, /Bellevue/);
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
      if (result.systemMessage) {
        prior.push(
          stored(
            { id: result.systemMessage.senderId, kind: 'system' },
            result.systemMessage.text,
            result.systemMessage.mentions,
          ),
        );
      }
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

describe('Check graph (Decisioner)', () => {
  const worker = { id: 'bot_seed_worker', kind: 'bot', displayName: 'Worker' };
  const checker = { id: 'bot_seed_checker', kind: 'bot', displayName: 'Checker' };
  const checkMembers = [worker, checker, human];
  const checkerJson = (verdict: string) =>
    'Assessment.\n```json\n' +
    JSON.stringify({ verdict, feedback: 'notes' }) +
    '\n```';
  const sendChecker = (text: string, priorMessages: FlowTranscriptMessage[] = []) =>
    applyGraphFlow({
      sender: checker,
      graph: CHECK_FLOW_GRAPH,
      text,
      members: checkMembers,
      priorMessages,
    });

  it('validates the seeded graph and round-trips rules/maxRounds', () => {
    assert.equal(validateFlowGraph(CHECK_FLOW_GRAPH).ok, true);
    assert.deepEqual(
      parseStoredFlowGraph(JSON.stringify(CHECK_FLOW_GRAPH)),
      CHECK_FLOW_GRAPH,
    );
    const decisioner = CHECK_FLOW_GRAPH.nodes.find(
      (node) => node.id === CHECK_DECISION_NODE_ID,
    );
    assert.equal(decisioner?.systemOp, 'decision');
    assert.equal(decisioner?.maxRounds, 3);
    assert.deepEqual(decisioner?.rules, [
      { label: 'pass', expression: 'verdict == "PASS"' },
      { label: 'revise', expression: 'verdict == "FAIL"' },
    ]);
  });

  it('routes human to Worker and Worker to Checker unconditionally', () => {
    const ask = applyGraphFlow({
      sender: human,
      graph: CHECK_FLOW_GRAPH,
      text: 'Write a short poem',
      members: checkMembers,
    });
    assert.deepEqual(botIds(ask.mentions), [worker.id]);
    const draft = applyGraphFlow({
      sender: worker,
      graph: CHECK_FLOW_GRAPH,
      text: 'A short poem',
      members: checkMembers,
    });
    assert.deepEqual(botIds(draft.mentions), [checker.id]);
  });

  it('FAIL verdict revises to Worker; PASS verdict passes to the human', () => {
    const revise = sendChecker(checkerJson('FAIL'));
    // Checker reply itself mentions nobody; the Decisioner message does.
    assert.deepEqual(botIds(revise.mentions), []);
    assert.ok(revise.systemMessage);
    assert.equal(revise.systemMessage.senderId, CHECK_DECISION_NODE_ID);
    assert.equal(revise.systemMessage.displayName, 'Decisioner');
    assert.match(
      revise.systemMessage.text,
      /^\[Decisioner\] revise — verdict == "FAIL" \(verdict="FAIL"\)/,
    );
    assert.deepEqual(botIds(revise.systemMessage.mentions), [worker.id]);
    // Upstream output is packaged for Worker.
    assert.match(revise.systemMessage.text, /"verdict":"FAIL"/);

    const pass = sendChecker(checkerJson('PASS'));
    assert.ok(pass.systemMessage);
    assert.match(
      pass.systemMessage.text,
      /^\[Decisioner\] pass — verdict == "PASS" \(verdict="PASS"\)/,
    );
    assert.deepEqual(botIds(pass.systemMessage.mentions), []);
    assert.deepEqual(
      pass.systemMessage.mentions.map((mention) => `${mention.kind}:${mention.id}`),
      [`user:${human.id}`],
    );

    // A lowercase verdict is invalid, not a pass: it takes else.
    const lowercase = sendChecker(checkerJson('pass'));
    assert.match(lowercase.systemMessage!.text, /^\[Decisioner\] else —/);
    assert.deepEqual(botIds(lowercase.systemMessage!.mentions), []);
  });

  it('missing/unparseable json takes else to the human, with a note', () => {
    for (const text of [
      'Looks fine to me',
      'Assessment.\n```json\nnot json\n```',
      'Assessment.\n```json\n[1,2]\n```',
      'Assessment.\n```json\n{"feedback":"no verdict"}\n```',
      'Assessment.\n```json\n{"verdict":"MAYBE"}\n```',
    ]) {
      const result = sendChecker(text);
      assert.ok(result.systemMessage, text);
      assert.match(result.systemMessage.text, /^\[Decisioner\] else — no rule matched/, text);
      assert.deepEqual(botIds(result.systemMessage.mentions), [], text);
      assert.equal(
        result.systemMessage.mentions.some((mention) => mention.kind === 'user'),
        true,
        text,
      );
    }
    assert.match(
      sendChecker('no block').systemMessage!.text,
      /no ```json block/,
    );
    assert.match(
      sendChecker('```json\nnope\n```').systemMessage!.text,
      /could not parse/,
    );
  });

  it('maxRounds caps revise rounds per human message, then else + note', () => {
    const prior: FlowTranscriptMessage[] = [stored(human, 'Write it')];
    for (let round = 1; round <= 3; round++) {
      const result = sendChecker(checkerJson('FAIL'), prior);
      assert.ok(result.systemMessage);
      assert.deepEqual(
        botIds(result.systemMessage.mentions),
        [worker.id],
        `round ${round}`,
      );
      prior.push(stored(checker, result.text));
      prior.push(
        stored(
          { id: result.systemMessage.senderId, kind: 'system' },
          result.systemMessage.text,
          result.systemMessage.mentions,
        ),
      );
      prior.push(stored(worker, `Draft ${round + 1}`));
    }
    const capped = sendChecker(checkerJson('FAIL'), prior);
    assert.ok(capped.systemMessage);
    assert.match(capped.systemMessage.text, /^\[Decisioner\] else —/);
    assert.match(capped.systemMessage.text, /\(revise limit reached\)/);
    assert.deepEqual(botIds(capped.systemMessage.mentions), []);
    assert.equal(
      capped.systemMessage.mentions.some((mention) => mention.kind === 'user'),
      true,
    );

    // A new human message resets the count.
    prior.push(stored(human, 'Try again with a shorter version'));
    const afterReset = sendChecker(checkerJson('FAIL'), prior);
    assert.deepEqual(botIds(afterReset.systemMessage!.mentions), [worker.id]);
    assert.doesNotMatch(afterReset.systemMessage!.text, /limit reached/);
  });
});

describe('Decisioner DSL', () => {
  it('compares fields against number/string/bool literals', () => {
    const fields = { score: 72, verdict: 'ok', done: true, ratio: 0.5 };
    assert.equal(evaluateDecisionExpression('score < 80', { fields }).matched, true);
    assert.equal(evaluateDecisionExpression('score >= 72', { fields }).matched, true);
    assert.equal(evaluateDecisionExpression('ratio > 0.25', { fields }).matched, true);
    assert.equal(
      evaluateDecisionExpression('verdict == "ok"', { fields }).matched,
      true,
    );
    assert.equal(
      evaluateDecisionExpression("verdict != 'bad'", { fields }).matched,
      true,
    );
    assert.equal(evaluateDecisionExpression('done == true', { fields }).matched, true);
    assert.equal(evaluateDecisionExpression('score <= -1', { fields }).matched, false);
  });

  it('supports and/or/parens with and binding tighter', () => {
    const fields = { a: 1, b: 2, c: 3 };
    assert.equal(
      evaluateDecisionExpression('a == 1 and b == 2 or c == 9', { fields }).matched,
      true,
    );
    assert.equal(
      evaluateDecisionExpression('a == 9 and (b == 2 or c == 3)', { fields }).matched,
      false,
    );
    assert.equal(
      evaluateDecisionExpression('(a == 9 or b == 2) and c == 3', { fields }).matched,
      true,
    );
  });

  it('text predicates and measures read the upstream text', () => {
    const text = 'Hello world\nsecond line here';
    assert.equal(
      evaluateDecisionExpression('text contains "world"', { text }).matched,
      true,
    );
    assert.equal(
      evaluateDecisionExpression('text not contains "mars"', { text }).matched,
      true,
    );
    assert.equal(
      evaluateDecisionExpression('text startsWith "Hello"', { text }).matched,
      true,
    );
    assert.equal(
      evaluateDecisionExpression('text endsWith "here"', { text }).matched,
      true,
    );
    assert.equal(evaluateDecisionExpression('lines(text) == 2', { text }).matched, true);
    assert.equal(evaluateDecisionExpression('words(text) >= 5', { text }).matched, true);
    assert.equal(
      evaluateDecisionExpression('length(text) > 10', { text }).matched,
      true,
    );
    assert.equal(evaluateDecisionExpression('lines(text) == 0', { text: '' }).matched, true);
  });

  it('missing or wrong-typed fields are false with a note, never a throw', () => {
    const missing = evaluateDecisionExpression('score >= 80', { fields: {} });
    assert.equal(missing.matched, false);
    assert.match(missing.notes.join(' '), /score is missing/);
    const wrong = evaluateDecisionExpression('score >= 80', {
      fields: { score: 'high' },
    });
    assert.equal(wrong.matched, false);
    assert.match(wrong.notes.join(' '), /not comparable/);
    assert.equal(wrong.values.score, '"high"');
    // An or-branch can still match around a missing field.
    const either = evaluateDecisionExpression('score >= 80 or text contains "done"', {
      fields: {},
      text: 'all done',
    });
    assert.equal(either.matched, true);
    assert.match(either.notes.join(' '), /missing/);
  });

  it('rejects malformed expressions at parse time', () => {
    for (const bad of [
      '',
      'score >> 80',
      'score >=',
      'score >= 80 and',
      '(score >= 80',
      'score = 80',
      'text contains 5',
      'lines(score) > 2',
      'score >= 80; evil()',
      'score >= "unterminated',
    ]) {
      assert.throws(() => parseDecisionExpression(bad), Error, bad);
    }
  });
});

describe('Decisioner validation', () => {
  const base = {
    nodes: [
      { id: HUMAN_NODE_ID, kind: 'human' },
      { id: 'w', kind: 'bot' },
      { id: 'c', kind: 'bot' },
      {
        id: 'sys_decision_1',
        kind: 'system',
        systemOp: 'decision',
        rules: [{ label: 'pass', expression: 'score >= 80' }],
      },
    ],
    edges: [
      { from: 'c', to: 'sys_decision_1' },
      { from: 'sys_decision_1', to: HUMAN_NODE_ID, condition: 'pass' },
      { from: 'sys_decision_1', to: 'w', condition: 'else' },
    ],
  };

  it('accepts a well-formed Decisioner and normalizes rule labels', () => {
    const ok = validateFlowGraph({
      ...base,
      nodes: base.nodes.map((node) =>
        node.id === 'sys_decision_1'
          ? { ...node, maxRounds: 2, rules: [{ label: 'Pass', expression: ' score >= 80 ' }] }
          : node,
      ),
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      const node = ok.graph.nodes.find((n) => n.id === 'sys_decision_1');
      assert.deepEqual(node?.rules, [{ label: 'pass', expression: 'score >= 80' }]);
      assert.equal(node?.maxRounds, 2);
    }
  });

  it('rejects malformed Decisioners', () => {
    const decisioner = base.nodes[3]!;
    const rejected: unknown[] = [
      // no rules / empty rules / rules on a bot / join on a Decisioner
      { ...base, nodes: [...base.nodes.slice(0, 3), { id: 'd', kind: 'system', systemOp: 'decision' }] },
      { ...base, nodes: [...base.nodes.slice(0, 3), { ...decisioner, rules: [] }] },
      { nodes: [{ id: 'c', kind: 'bot', rules: [{ label: 'x', expression: 'a > 1' }] }], edges: [] },
      { ...base, nodes: [...base.nodes.slice(0, 3), { ...decisioner, join: 'all' }] },
      // else rule, duplicate rule label, unparseable expression
      { ...base, nodes: [...base.nodes.slice(0, 3), { ...decisioner, rules: [{ label: 'else', expression: 'score >= 80' }] }] },
      {
        ...base,
        nodes: [
          ...base.nodes.slice(0, 3),
          {
            ...decisioner,
            rules: [
              { label: 'pass', expression: 'score >= 80' },
              { label: 'pass', expression: 'score >= 90' },
            ],
          },
        ],
      },
      { ...base, nodes: [...base.nodes.slice(0, 3), { ...decisioner, rules: [{ label: 'pass', expression: 'score >> 80' }] }] },
      // two inbound edges / human inbound / no inbound
      { ...base, edges: [...base.edges, { from: 'w', to: 'sys_decision_1' }] },
      {
        ...base,
        edges: [
          { from: HUMAN_NODE_ID, to: 'sys_decision_1' },
          ...base.edges.slice(1),
        ],
      },
      { ...base, edges: base.edges.slice(1) },
      // missing else, unconditional outbound, branch to a system node
      {
        ...base,
        edges: [
          base.edges[0],
          base.edges[1],
          { from: 'sys_decision_1', to: 'w', condition: 'revise' },
        ],
      },
      {
        ...base,
        edges: [base.edges[0], { from: 'sys_decision_1', to: 'w' }],
      },
      {
        nodes: [
          ...base.nodes,
          { id: 'sys_join_1', kind: 'system', systemOp: 'join' },
        ],
        edges: [
          ...base.edges,
          { from: 'sys_decision_1', to: 'sys_join_1', condition: 'go' },
        ],
      },
      // rule label without a matching edge, edge label without a rule
      {
        ...base,
        nodes: [
          ...base.nodes.slice(0, 3),
          { ...decisioner, rules: [{ label: 'ship', expression: 'score >= 80' }] },
        ],
      },
      {
        ...base,
        edges: [
          ...base.edges,
          { from: 'sys_decision_1', to: 'w', condition: 'revise' },
        ],
      },
      // maxRounds on a Joiner / human still rejected
      { nodes: [{ id: 'j', kind: 'system', systemOp: 'join', maxRounds: 2 }], edges: [] },
      { nodes: [{ id: HUMAN_NODE_ID, kind: 'human', maxRounds: 2 }], edges: [] },
    ];
    for (const graph of rejected) {
      assert.equal(validateFlowGraph(graph).ok, false, JSON.stringify(graph));
    }
  });

  it('allows a Joiner to feed a Decisioner, and chains them at runtime', () => {
    const graph: FlowGraph = {
      nodes: [
        { id: HUMAN_NODE_ID, kind: 'human' },
        { id: 'bot_a', kind: 'bot' },
        { id: 'bot_b', kind: 'bot' },
        { id: 'sys_join_1', kind: 'system', systemOp: 'join' },
        {
          id: 'sys_decision_1',
          kind: 'system',
          systemOp: 'decision',
          rules: [{ label: 'pass', expression: 'score >= 80' }],
        },
        { id: 'bot_r', kind: 'bot' },
      ],
      edges: [
        { from: 'bot_a', to: 'sys_join_1' },
        { from: 'bot_b', to: 'sys_join_1' },
        { from: 'sys_join_1', to: 'sys_decision_1' },
        { from: 'sys_decision_1', to: 'bot_r', condition: 'pass' },
        { from: 'sys_decision_1', to: HUMAN_NODE_ID, condition: 'else' },
      ],
    };
    assert.equal(validateFlowGraph(graph).ok, true);
    const roster = [
      { id: 'bot_a', kind: 'bot', displayName: 'A' },
      { id: 'bot_b', kind: 'bot', displayName: 'B' },
      { id: 'bot_r', kind: 'bot', displayName: 'R' },
      human,
    ];
    const prior: FlowTranscriptMessage[] = [
      stored(human, 'Judge these'),
      stored({ id: 'bot_a', kind: 'bot' }, 'Piece A'),
    ];
    const completing = applyGraphFlow({
      sender: { id: 'bot_b', kind: 'bot' },
      graph,
      text: 'Piece B\n```json\n{"score": 91}\n```',
      members: roster,
      priorMessages: prior,
    });
    assert.deepEqual(botIds(completing.mentions), []);
    assert.ok(completing.systemMessage);
    // Singular system message: the Decisioner's, over the Joiner bundle.
    assert.equal(completing.systemMessage.senderId, 'sys_decision_1');
    assert.equal(completing.systemMessage.displayName, 'Decisioner');
    assert.match(completing.systemMessage.text, /^\[Decisioner\] pass — score >= 80 \(score=91\)/);
    assert.match(completing.systemMessage.text, /\[Joiner complete\] Collected 2 replies\./);
    assert.match(completing.systemMessage.text, /Piece A/);
    assert.deepEqual(botIds(completing.systemMessage.mentions), ['bot_r']);
  });
});

describe('legacy conditional bot edges (ROUTE)', () => {
  const worker = { id: 'bot_w', kind: 'bot', displayName: 'Worker' };
  const checker = { id: 'bot_c', kind: 'bot', displayName: 'Checker' };
  const roster = [worker, checker, human];
  const graph: FlowGraph = {
    nodes: [
      { id: HUMAN_NODE_ID, kind: 'human' },
      { id: worker.id, kind: 'bot' },
      { id: checker.id, kind: 'bot', maxRounds: 3 },
    ],
    edges: [
      { from: HUMAN_NODE_ID, to: worker.id },
      { from: worker.id, to: checker.id },
      { from: checker.id, to: HUMAN_NODE_ID, condition: 'pass' },
      { from: checker.id, to: worker.id, condition: 'revise' },
      { from: checker.id, to: HUMAN_NODE_ID, condition: 'else' },
    ],
  };
  const sendChecker = (text: string, priorMessages: FlowTranscriptMessage[] = []) =>
    applyGraphFlow({ sender: checker, graph, text, members: roster, priorMessages });

  it('validates conditional groups and rejects malformed ones', () => {
    assert.equal(validateFlowGraph(graph).ok, true);
    const nodes = [
      { id: HUMAN_NODE_ID, kind: 'human' },
      { id: 'w', kind: 'bot' },
      { id: 'c', kind: 'bot', maxRounds: 3 },
    ];
    // Mixed conditional + unconditional from one sender.
    assert.equal(
      validateFlowGraph({
        nodes,
        edges: [
          { from: 'c', to: 'w', condition: 'revise' },
          { from: 'c', to: HUMAN_NODE_ID },
        ],
      }).ok,
      false,
    );
    // Duplicate label (case-insensitive).
    assert.equal(
      validateFlowGraph({
        nodes,
        edges: [
          { from: 'c', to: 'w', condition: 'Revise' },
          { from: 'c', to: HUMAN_NODE_ID, condition: 'revise' },
          { from: 'c', to: HUMAN_NODE_ID, condition: 'else' },
        ],
      }).ok,
      false,
    );
    // Missing else.
    assert.equal(
      validateFlowGraph({
        nodes,
        edges: [{ from: 'c', to: 'w', condition: 'revise' }],
      }).ok,
      false,
    );
    // Condition on a human sender.
    assert.equal(
      validateFlowGraph({
        nodes,
        edges: [
          { from: HUMAN_NODE_ID, to: 'w', condition: 'go' },
          { from: HUMAN_NODE_ID, to: 'c', condition: 'else' },
        ],
      }).ok,
      false,
    );
    // Bad maxRounds values.
    for (const maxRounds of [0, -1, 1.5, '3']) {
      assert.equal(
        validateFlowGraph({
          nodes: [{ id: 'c', kind: 'bot', maxRounds }],
          edges: [],
        }).ok,
        false,
      );
    }
    // Same from/to with different labels is not a duplicate edge.
    const twoToHuman = validateFlowGraph({
      nodes,
      edges: [
        { from: 'c', to: HUMAN_NODE_ID, condition: 'Pass' },
        { from: 'c', to: HUMAN_NODE_ID, condition: 'else' },
      ],
    });
    assert.equal(twoToHuman.ok, true);
    if (twoToHuman.ok) {
      assert.deepEqual(
        twoToHuman.graph.edges.map((edge) => edge.condition),
        ['pass', 'else'],
      );
    }
  });

  it('pass mentions only the human; revise mentions only Worker', () => {
    const pass = sendChecker('Final result.\nROUTE: pass');
    assert.deepEqual(botIds(pass.mentions), []);
    assert.deepEqual(
      pass.mentions.map((mention) => `${mention.kind}:${mention.id}`),
      [`user:${human.id}`],
    );
    const revise = sendChecker('Missing the deadline.\nROUTE: revise');
    assert.deepEqual(botIds(revise.mentions), [worker.id]);
    assert.equal(revise.mentions.some((mention) => mention.kind === 'user'), false);
  });

  it('missing or unrecognized ROUTE takes the else edge to the human', () => {
    for (const text of ['Looks fine to me', 'Hmm.\nROUTE: maybe', 'ROUTE: pass please']) {
      const result = sendChecker(text);
      assert.deepEqual(botIds(result.mentions), [], text);
      assert.equal(
        result.mentions.some((mention) => mention.kind === 'user'),
        true,
        text,
      );
    }
  });

  it('label match is case-insensitive and the last ROUTE line wins', () => {
    const result = sendChecker('First thought.\nROUTE: pass\nActually no.\nroute: Revise');
    assert.deepEqual(botIds(result.mentions), [worker.id]);
  });

  it('maxRounds caps revise rounds per human message, then else + note', () => {
    const prior: FlowTranscriptMessage[] = [stored(human, 'Write it')];
    for (let round = 1; round <= 3; round++) {
      const result = sendChecker(`Fix ${round}.\nROUTE: revise`, prior);
      assert.deepEqual(botIds(result.mentions), [worker.id], `round ${round}`);
      prior.push(stored(checker, result.text));
      prior.push(stored(worker, `Draft ${round + 1}`));
    }
    const capped = sendChecker('Still not right.\nROUTE: revise', prior);
    assert.deepEqual(botIds(capped.mentions), []);
    assert.equal(capped.mentions.some((mention) => mention.kind === 'user'), true);
    assert.match(capped.text, /\(revise limit reached\)/);

    // A new human message resets the count.
    prior.push(stored(human, 'Try again with a shorter version'));
    const afterReset = sendChecker('Fix once more.\nROUTE: revise', prior);
    assert.deepEqual(botIds(afterReset.mentions), [worker.id]);
    assert.doesNotMatch(afterReset.text, /limit reached/);
  });

  it('join gating still applies to the selected branch target', () => {
    const gated: FlowGraph = {
      nodes: [
        { id: HUMAN_NODE_ID, kind: 'human' },
        { id: 'bot_c', kind: 'bot' },
        { id: 'bot_w', kind: 'bot' },
        { id: 'bot_x', kind: 'bot', join: 'all' },
      ],
      edges: [
        { from: 'bot_c', to: 'bot_x', condition: 'go' },
        { from: 'bot_c', to: HUMAN_NODE_ID, condition: 'else' },
        { from: 'bot_w', to: 'bot_x' },
      ],
    };
    const gatedRoster = [
      { id: 'bot_c', kind: 'bot', displayName: 'C' },
      { id: 'bot_w', kind: 'bot', displayName: 'W' },
      { id: 'bot_x', kind: 'bot', displayName: 'X' },
      human,
    ];
    const early = applyGraphFlow({
      sender: { id: 'bot_c', kind: 'bot' },
      graph: gated,
      text: 'Ready.\nROUTE: go',
      members: gatedRoster,
      priorMessages: [],
    });
    assert.deepEqual(botIds(early.mentions), []);
    const completing = applyGraphFlow({
      sender: { id: 'bot_c', kind: 'bot' },
      graph: gated,
      text: 'Ready.\nROUTE: go',
      members: gatedRoster,
      priorMessages: [stored({ id: 'bot_w', kind: 'bot' }, 'Piece')],
    });
    assert.deepEqual(botIds(completing.mentions), ['bot_x']);
  });
});
