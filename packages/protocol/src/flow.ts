import type { MessageMention } from './mentions.js';
import { mentionsFromMessage, parseAnnotatedMentions } from './mentions.js';

/**
 * Flow graphs. A room stores only a flow id (or none). It does not keep run
 * state, and it does not decide mentions.
 *
 * Every flow is a graph: bot nodes, one optional human node, optional
 * system nodes, directed edges. Mentions on a send are exactly the
 * sender's outgoing targets on that graph, with join exceptions.
 *
 * A system node with `systemOp: 'join'` is a non-AI Joiner: it waits
 * until every bot with an edge into it has replied in the current round,
 * then the executor returns a `systemMessage` bundling the human ask and
 * each inbound bot's latest reply, mentioning the Joiner's one outgoing
 * target. Worker replies into a Joiner clear peer mentions and wake
 * nobody directly. The round boundary is the Joiner's previous system
 * message. No timeout: a silent inbound bot means the Joiner never fires.
 *
 * Legacy: a bot node marked `join: 'all'` is an aggregator, mentioned
 * only by the reply that completes its join. Earlier replies clear peer
 * mentions and wake nobody. When the aggregator then speaks, that
 * message is its summary: it addresses its outgoing targets except the
 * bots it collected from, so a dispatcher that is its own aggregator
 * does not fan out again until its next message.
 *
 * A bot's outgoing edges may instead be conditional: every edge carries
 * a label, exactly one is `else`, and the bot's message ends with
 * `ROUTE: <label>`. Only the matching target is mentioned; a missing or
 * unrecognized label takes the `else` edge. `maxRounds` on that bot caps
 * how many times one non-`else` label may route to another bot since the
 * last human message; beyond the cap the `else` edge is taken instead.
 *
 * Chain, Collect, and Check are seeded graphs (below), not special code. This
 * does not decide whether a bot replies.
 */

/** Seeded Chain flow id. The flow itself is `CHAIN_FLOW_GRAPH`. */
export const CHAIN_FLOW_ID = 'flow_seed_chain';

/** Seeded Collect flow id. The flow itself is `COLLECT_FLOW_GRAPH`. */
export const COLLECT_FLOW_ID = 'flow_seed_collect';

/** Seeded Check flow id. The flow itself is `CHECK_FLOW_GRAPH`. */
export const CHECK_FLOW_ID = 'flow_seed_check';

/** Node id of the single human participant. Bot nodes use the bot id. */
export const HUMAN_NODE_ID = 'human';

export interface FlowNode {
  id: string;
  kind: 'bot' | 'human' | 'system';
  /**
   * System nodes only: the deterministic operation this node performs.
   * v1 has one op, `join` (wait for all inbound bots, bundle replies).
   * A system node is not a bot: no registration, membership, or duty.
   */
  systemOp?: 'join';
  /**
   * Aggregator (bot nodes only): mentioned only once every bot with an
   * edge into this node has replied since this node last spoke. Absent
   * means the node reacts to each sender immediately.
   */
  join?: 'all';
  /**
   * Conditional-routing loop guard (bot nodes only): at most this many
   * sends with the same non-`else` ROUTE label to a bot target since the
   * last human message. The next such send takes the `else` edge instead.
   */
  maxRounds?: number;
  /**
   * Canvas editor layout only. The executor ignores it; absent means the
   * editor auto-layouts the node.
   */
  position?: { x: number; y: number };
}

export interface FlowEdge {
  from: string;
  to: string;
  /**
   * Branch label. Absent means unconditional. A bot's outgoing edges are
   * either all unconditional or all conditional, with unique labels and
   * exactly one `else`; the sender selects one with a final
   * `ROUTE: <label>` line. Labels are stored lowercase.
   */
  condition?: string;
}

export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

/**
 * Seeded Chain graph: Brief → Outline → Compose → Polish. Polish has no
 * outgoing edge, so its reply clears peer mentions and the human sees
 * that summary. No human node — a human send keeps its own mentions.
 */
export const CHAIN_FLOW_GRAPH: FlowGraph = {
  nodes: [
    { id: 'bot_seed_brief', kind: 'bot' },
    { id: 'bot_seed_outline', kind: 'bot' },
    { id: 'bot_seed_compose', kind: 'bot' },
    { id: 'bot_seed_polish', kind: 'bot' },
  ],
  edges: [
    { from: 'bot_seed_brief', to: 'bot_seed_outline' },
    { from: 'bot_seed_outline', to: 'bot_seed_compose' },
    { from: 'bot_seed_compose', to: 'bot_seed_polish' },
  ],
};

export const COLLECT_JOIN_NODE_ID = 'sys_join_collect';

/**
 * Seeded Collect graph, one phase per bot:
 * human → Dispatcher → Survey / Researcher → Join(system) → Reviewer → human.
 * The Joiner waits for both workers, then bundles the ask and both
 * replies into one system message mentioning Reviewer. Bot ids are the
 * historical seed ids (dispatch / survey / review) plus researcher;
 * display names come from each bot process on register.
 */
export const COLLECT_FLOW_GRAPH: FlowGraph = {
  nodes: [
    { id: HUMAN_NODE_ID, kind: 'human' },
    { id: 'bot_seed_dispatch', kind: 'bot' },
    { id: 'bot_seed_survey', kind: 'bot' },
    { id: 'bot_seed_researcher', kind: 'bot' },
    { id: COLLECT_JOIN_NODE_ID, kind: 'system', systemOp: 'join' },
    { id: 'bot_seed_review', kind: 'bot' },
  ],
  edges: [
    { from: HUMAN_NODE_ID, to: 'bot_seed_dispatch' },
    { from: 'bot_seed_dispatch', to: 'bot_seed_survey' },
    { from: 'bot_seed_dispatch', to: 'bot_seed_researcher' },
    { from: 'bot_seed_survey', to: COLLECT_JOIN_NODE_ID },
    { from: 'bot_seed_researcher', to: COLLECT_JOIN_NODE_ID },
    { from: COLLECT_JOIN_NODE_ID, to: 'bot_seed_review' },
    { from: 'bot_seed_review', to: HUMAN_NODE_ID },
  ],
};

/**
 * Seeded Check graph (quality gate):
 * human → Worker → Checker, then Checker branches on its final
 * `ROUTE:` line — pass/else to the human, revise back to Worker.
 * Checker may send at most 3 revise rounds per human message.
 */
export const CHECK_FLOW_GRAPH: FlowGraph = {
  nodes: [
    { id: HUMAN_NODE_ID, kind: 'human' },
    { id: 'bot_seed_worker', kind: 'bot' },
    { id: 'bot_seed_checker', kind: 'bot', maxRounds: 3 },
  ],
  edges: [
    { from: HUMAN_NODE_ID, to: 'bot_seed_worker' },
    { from: 'bot_seed_worker', to: 'bot_seed_checker' },
    { from: 'bot_seed_checker', to: HUMAN_NODE_ID, condition: 'pass' },
    { from: 'bot_seed_checker', to: 'bot_seed_worker', condition: 'revise' },
    { from: 'bot_seed_checker', to: HUMAN_NODE_ID, condition: 'else' },
  ],
};

export interface FlowMember {
  id: string;
  kind: string;
  displayName?: string;
}

/** One message already stored in the room. Join progress reads these. */
export interface FlowTranscriptMessage {
  sender: { id: string; kind: string };
  text?: string;
  mentions?: readonly MessageMention[];
}

export interface ApplyFlowInput {
  sender: { id: string; kind: string };
  /** The graph saved on the room's flow. */
  graph?: FlowGraph | null;
  text: string;
  /** Model mentions already resolved for this send (structured + annotated). */
  mentions?: readonly MessageMention[];
  /** Roster used to label targets. Human targets expand to user members. */
  members?: readonly FlowMember[];
  /**
   * Messages already stored, oldest first. Join progress is recomputed
   * from this. The room does not store this list.
   */
  priorMessages?: readonly FlowTranscriptMessage[];
}

export interface ApplyFlowResult {
  text: string;
  mentions: MessageMention[];
  /** True when the graph replaced mentions or cleared peer mentions. */
  applied: boolean;
  /**
   * Present when this send completed a system Joiner. The caller persists
   * and broadcasts it after the triggering message, with sender
   * `{ id: senderId, kind: 'system' }`. Its mentions wake the downstream
   * node through normal mention auto-act.
   */
  systemMessage?: FlowSystemMessage;
}

export interface FlowSystemMessage {
  /** The system node id; also the stored message's sender id. */
  senderId: string;
  text: string;
  mentions: MessageMention[];
}

export type FlowGraphValidation =
  | { ok: true; graph: FlowGraph }
  | { ok: false; message: string };

export function emptyFlowGraph(): FlowGraph {
  return { nodes: [], edges: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Strict graph check for creates and saves.
 * Bot ids are not looked up here — the server checks that each bot exists.
 */
export function validateFlowGraph(raw: unknown): FlowGraphValidation {
  if (!isRecord(raw)) {
    return { ok: false, message: 'graph must be an object with nodes and edges' };
  }
  if (!Array.isArray(raw.nodes)) {
    return { ok: false, message: 'graph.nodes must be an array' };
  }
  if (!Array.isArray(raw.edges)) {
    return { ok: false, message: 'graph.edges must be an array' };
  }

  const nodes: FlowNode[] = [];
  const nodeIds = new Set<string>();
  let human = false;
  for (const item of raw.nodes) {
    if (!isRecord(item) || typeof item.id !== 'string') {
      return { ok: false, message: 'each node needs an id and kind bot, human, or system' };
    }
    const id = item.id.trim();
    if (!id) {
      return { ok: false, message: 'each node needs an id and kind bot, human, or system' };
    }
    if (item.kind !== 'bot' && item.kind !== 'human' && item.kind !== 'system') {
      return { ok: false, message: 'each node needs an id and kind bot, human, or system' };
    }
    if (item.kind === 'system' && item.systemOp !== 'join') {
      return { ok: false, message: "a system node needs systemOp 'join'" };
    }
    if (item.kind !== 'system' && item.systemOp !== undefined) {
      return { ok: false, message: 'only a system node can have systemOp' };
    }
    if (item.join !== undefined && (item.kind !== 'bot' || item.join !== 'all')) {
      return { ok: false, message: 'only a bot node can join, and join must be all' };
    }
    if (
      item.maxRounds !== undefined &&
      (item.kind !== 'bot' ||
        typeof item.maxRounds !== 'number' ||
        !Number.isInteger(item.maxRounds) ||
        item.maxRounds < 1)
    ) {
      return { ok: false, message: 'maxRounds must be a positive integer on a bot node' };
    }
    if (
      item.position !== undefined &&
      (!isRecord(item.position) ||
        typeof item.position.x !== 'number' ||
        typeof item.position.y !== 'number' ||
        !Number.isFinite(item.position.x) ||
        !Number.isFinite(item.position.y))
    ) {
      return { ok: false, message: 'node position must have finite x and y' };
    }
    if (item.kind === 'human') {
      if (human) return { ok: false, message: 'a flow can have only one human node' };
      if (id !== HUMAN_NODE_ID) {
        return { ok: false, message: 'the human node id must be human' };
      }
      human = true;
    } else if (id === HUMAN_NODE_ID) {
      return { ok: false, message: 'only the human node can use the human id' };
    }
    if (nodeIds.has(id)) {
      return { ok: false, message: 'a flow cannot repeat a node' };
    }
    nodeIds.add(id);
    const node: FlowNode = { id, kind: item.kind };
    if (item.systemOp === 'join') node.systemOp = 'join';
    if (item.join === 'all') node.join = 'all';
    if (typeof item.maxRounds === 'number') node.maxRounds = item.maxRounds;
    if (isRecord(item.position)) {
      node.position = { x: item.position.x as number, y: item.position.y as number };
    }
    nodes.push(node);
  }

  const kindById = new Map(nodes.map((node) => [node.id, node.kind]));
  const edges: FlowEdge[] = [];
  const seenEdges = new Set<string>();
  for (const item of raw.edges) {
    if (!isRecord(item) || typeof item.from !== 'string' || typeof item.to !== 'string') {
      return { ok: false, message: 'each edge needs from and to' };
    }
    const from = item.from.trim();
    const to = item.to.trim();
    if (!from || !to) return { ok: false, message: 'each edge needs from and to' };
    if (!nodeIds.has(from) || !nodeIds.has(to)) {
      return { ok: false, message: 'edge endpoints must be nodes on the flow' };
    }
    if (from === to) return { ok: false, message: 'an edge cannot point at its own node' };
    let condition: string | undefined;
    if (item.condition !== undefined) {
      if (typeof item.condition !== 'string' || !item.condition.trim()) {
        return { ok: false, message: 'edge condition must be a non-empty label' };
      }
      condition = item.condition.trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9_-]*$/.test(condition)) {
        return {
          ok: false,
          message: 'edge condition must be one label of letters, digits, - or _',
        };
      }
      if (kindById.get(from) !== 'bot') {
        return { ok: false, message: 'only a bot node can have conditional edges' };
      }
    }
    const key = `${from}\0${to}\0${condition ?? ''}`;
    if (seenEdges.has(key)) return { ok: false, message: 'duplicate edge' };
    seenEdges.add(key);
    const edge: FlowEdge = { from, to };
    if (condition !== undefined) edge.condition = condition;
    edges.push(edge);
  }

  // Per sender: outgoing edges are all unconditional or all conditional.
  // Conditional groups need unique labels and exactly one `else` fallback.
  const outgoingByFrom = new Map<string, FlowEdge[]>();
  for (const edge of edges) {
    const group = outgoingByFrom.get(edge.from) ?? [];
    group.push(edge);
    outgoingByFrom.set(edge.from, group);
  }
  for (const group of outgoingByFrom.values()) {
    const conditional = group.filter((edge) => edge.condition !== undefined);
    if (!conditional.length) continue;
    if (conditional.length !== group.length) {
      return {
        ok: false,
        message: "a node's outgoing edges must be all conditional or all unconditional",
      };
    }
    const labels = new Set<string>();
    for (const edge of conditional) {
      if (labels.has(edge.condition!)) {
        return { ok: false, message: 'conditional edge labels must be unique per node' };
      }
      labels.add(edge.condition!);
    }
    if (!labels.has('else')) {
      return { ok: false, message: 'conditional edges need exactly one else edge' };
    }
  }

  // System Joiner shape: at least two inbound edges, all from bots, and
  // exactly one outgoing edge to a bot or the human. Conditional outgoing
  // edges are already rejected above (only bots can send those).
  for (const node of nodes) {
    if (node.kind !== 'system') continue;
    const inbound = edges.filter((edge) => edge.to === node.id);
    const outbound = edges.filter((edge) => edge.from === node.id);
    if (inbound.length < 2 || inbound.some((edge) => kindById.get(edge.from) !== 'bot')) {
      return {
        ok: false,
        message: 'a system join node needs at least two inbound edges, all from bots',
      };
    }
    if (outbound.length !== 1 || kindById.get(outbound[0]!.to) === 'system') {
      return {
        ok: false,
        message: 'a system join node needs exactly one outgoing edge to a bot or human',
      };
    }
  }

  return { ok: true, graph: { nodes, edges } };
}

/** Read a stored graph. Invalid JSON or an invalid graph means an empty graph. */
export function parseStoredFlowGraph(raw: unknown): FlowGraph {
  let value = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return emptyFlowGraph();
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return emptyFlowGraph();
    }
  }
  const parsed = validateFlowGraph(value);
  return parsed.ok ? parsed.graph : emptyFlowGraph();
}

function stripAnnotated(text: string, drop: (mention: MessageMention) => boolean): string {
  const ranges = parseAnnotatedMentions(text)
    .filter((mention) => mention.range && drop(mention))
    .map((mention) => mention.range!)
    .sort((a, b) => b.start - a.start);
  let out = text;
  for (const range of ranges) {
    if (range.start < 0 || range.end > out.length || range.start >= range.end) continue;
    out = out.slice(0, range.start) + out.slice(range.end);
  }
  return out;
}

function tidy(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** `@Name` token the annotation parser accepts (no spaces or parentheses). */
function annotationLabel(id: string, displayName?: string): string {
  const name = displayName?.trim() ?? '';
  if (name && !/[\s(@（)）]/.test(name)) return name;
  return id;
}

function formatAnnotatedMention(
  id: string,
  kind: 'bot' | 'user',
  displayName?: string,
): string {
  return `@${annotationLabel(id, displayName)} (id=${id} kind=${kind})`;
}

function withoutRanges(mentions: readonly MessageMention[]): MessageMention[] {
  return mentions.map((mention) => {
    const copy: MessageMention = { id: mention.id, kind: mention.kind };
    if (mention.displayName !== undefined) copy.displayName = mention.displayName;
    return copy;
  });
}

function senderNode(sender: { id: string; kind: string }, graph: FlowGraph): FlowNode | undefined {
  if (sender.kind === 'bot') {
    return graph.nodes.find((node) => node.kind === 'bot' && node.id === sender.id);
  }
  if (sender.kind === 'user') {
    return graph.nodes.find((node) => node.kind === 'human');
  }
  return undefined;
}

function outgoingNodes(graph: FlowGraph, fromId: string): FlowNode[] {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const out: FlowNode[] = [];
  const seen = new Set<string>();
  for (const edge of graph.edges) {
    if (edge.from !== fromId || seen.has(edge.to)) continue;
    const node = byId.get(edge.to);
    if (!node) continue;
    seen.add(edge.to);
    out.push(node);
  }
  return out;
}

function outgoingEdges(graph: FlowGraph, fromId: string): FlowEdge[] {
  return graph.edges.filter((edge) => edge.from === fromId);
}

/** Last `ROUTE: <label>` line in a message, lowercased; undefined if none. */
export function parseRouteLabel(text: string): string | undefined {
  let label: string | undefined;
  for (const match of text.matchAll(
    /^\s*ROUTE\s*:\s*([A-Za-z0-9][A-Za-z0-9_-]*)\s*$/gim,
  )) {
    label = match[1]!.toLowerCase();
  }
  return label;
}

/**
 * Prior sends by `senderId` carrying ROUTE `label`, counting only since
 * the last human (user) message. A new human message resets the count.
 */
function routeRoundsSinceHuman(
  prior: readonly FlowTranscriptMessage[],
  senderId: string,
  label: string,
): number {
  let count = 0;
  for (let index = prior.length - 1; index >= 0; index--) {
    const message = prior[index]!;
    if (message.sender.kind === 'user') break;
    if (message.sender.kind !== 'bot' || message.sender.id !== senderId) continue;
    if (message.text && parseRouteLabel(message.text) === label) count++;
  }
  return count;
}

/** Bot nodes with an edge into `nodeId` — the set a join waits for. */
function incomingBotIds(graph: FlowGraph, nodeId: string): string[] {
  const kindById = new Map(graph.nodes.map((node) => [node.id, node.kind]));
  const out: string[] = [];
  for (const edge of graph.edges) {
    if (edge.to !== nodeId) continue;
    if (kindById.get(edge.from) !== 'bot') continue;
    if (!out.includes(edge.from)) out.push(edge.from);
  }
  return out;
}

/** Bot senders since `nodeId` last spoke (every bot sender if it never has). */
function spokenSince(
  prior: readonly FlowTranscriptMessage[],
  nodeId: string,
): Set<string> {
  const spoken = new Set<string>();
  for (let index = prior.length - 1; index >= 0; index--) {
    const message = prior[index]!;
    if (message.sender.kind !== 'bot') continue;
    if (message.sender.id === nodeId) break;
    spoken.add(message.sender.id);
  }
  return spoken;
}

interface BuiltMention {
  id: string;
  kind: 'bot' | 'user';
  displayName?: string;
  token: string;
}

function mentionsForTargets(
  targets: readonly FlowNode[],
  members: readonly FlowMember[] | undefined,
): BuiltMention[] {
  const built: BuiltMention[] = [];
  const seen = new Set<string>();
  for (const target of targets) {
    if (target.kind === 'bot') {
      const key = `bot:${target.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const member = members?.find((row) => row.id === target.id);
      const displayName = member?.displayName?.trim() || undefined;
      const row: BuiltMention = {
        id: target.id,
        kind: 'bot',
        token: formatAnnotatedMention(target.id, 'bot', displayName),
      };
      if (displayName) row.displayName = displayName;
      built.push(row);
      continue;
    }
    const users: FlowMember[] = [];
    const userIds = new Set<string>();
    for (const member of members ?? []) {
      if (member.kind !== 'user' || !member.id || userIds.has(member.id)) continue;
      userIds.add(member.id);
      users.push(member);
    }
    for (const user of users) {
      const key = `user:${user.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const displayName = user.displayName?.trim() || undefined;
      const row: BuiltMention = {
        id: user.id,
        kind: 'user',
        token: formatAnnotatedMention(user.id, 'user', displayName),
      };
      if (displayName) row.displayName = displayName;
      built.push(row);
    }
  }
  return built;
}

function placeMentions(
  body: string,
  built: readonly BuiltMention[],
): { text: string; mentions: MessageMention[] } {
  if (!built.length) return { text: body, mentions: [] };
  let text = body ? `${body}\n\n` : '';
  const mentions: MessageMention[] = [];
  built.forEach((item, index) => {
    if (index > 0) text += ' ';
    const start = text.length;
    text += item.token;
    const mention: MessageMention = {
      id: item.id,
      kind: item.kind,
      range: { start, end: text.length },
    };
    if (item.displayName !== undefined) mention.displayName = item.displayName;
    mentions.push(mention);
  });
  return { text, mentions };
}

function clearPeerMentions(input: ApplyFlowInput): ApplyFlowResult {
  const mentions = input.mentions ?? [];
  const text = tidy(stripAnnotated(input.text, (mention) => mention.kind === 'bot'));
  const kept = withoutRanges(mentions.filter((mention) => mention.kind !== 'bot'));
  return {
    text,
    mentions: mentionsFromMessage({ text, mentions: kept }),
    applied: true,
  };
}


/**
 * System Joiner completion for this send, or undefined when the join is
 * incomplete or this sender already replied in the current round. The
 * round starts after the Joiner's previous system message. The bundle
 * carries the latest human ask of the round (when there is one) and each
 * inbound bot's latest reply, in inbound-edge order.
 */
function buildJoinSystemMessage(
  graph: FlowGraph,
  joinNode: FlowNode,
  input: ApplyFlowInput,
  prior: readonly FlowTranscriptMessage[],
): FlowSystemMessage | undefined {
  const inbound = incomingBotIds(graph, joinNode.id);
  if (!inbound.includes(input.sender.id)) return undefined;

  let boundary = -1;
  for (let index = prior.length - 1; index >= 0; index--) {
    const message = prior[index]!;
    if (message.sender.kind === 'system' && message.sender.id === joinNode.id) {
      boundary = index;
      break;
    }
  }
  const round = prior.slice(boundary + 1);
  const spoken = new Set(
    round.filter((m) => m.sender.kind === 'bot').map((m) => m.sender.id),
  );
  // Duplicate reply in the same round: the join fires exactly once, on
  // the last not-yet-replied inbound bot's first reply.
  if (spoken.has(input.sender.id)) return undefined;
  if (!inbound.every((id) => id === input.sender.id || spoken.has(id))) {
    return undefined;
  }

  const latestReply = new Map<string, string>();
  for (const message of round) {
    if (message.sender.kind === 'bot' && inbound.includes(message.sender.id)) {
      latestReply.set(message.sender.id, message.text ?? '');
    }
  }
  latestReply.set(input.sender.id, input.text);

  let humanAsk: string | undefined;
  for (const message of round) {
    if (message.sender.kind === 'user' && message.text) humanAsk = message.text;
  }

  const sections = [`[Join complete] Collected ${inbound.length} replies.`];
  if (humanAsk) {
    sections.push(`Human ask:\n${tidy(stripAnnotated(humanAsk, () => true))}`);
  }
  for (const id of inbound) {
    const displayName =
      input.members?.find((member) => member.id === id)?.displayName?.trim() || id;
    const reply = tidy(stripAnnotated(latestReply.get(id) ?? '', () => true));
    sections.push(`--- ${displayName} ---\n${reply}`);
  }

  const outbound = outgoingEdges(graph, joinNode.id)[0];
  const downstream = outbound
    ? graph.nodes.find((node) => node.id === outbound.to)
    : undefined;
  const placed = placeMentions(
    sections.join('\n\n'),
    downstream ? mentionsForTargets([downstream], input.members) : [],
  );
  return { senderId: joinNode.id, text: placed.text, mentions: placed.mentions };
}

/**
 * Run a flow graph. Mentions are exactly this sender's outgoing targets
 * on the graph saved for this flow. No outgoing edges clears peer
 * mentions. A user sender matches the human node; a bot sender matches
 * that bot id; a sender with no node is unchanged.
 *
 * A send into a system Joiner clears peer mentions; when it completes
 * the join, the result also carries a `systemMessage` bundle mentioning
 * the downstream node. Legacy bot join targets are mentioned only by
 * the reply that completes the join (see the file header). A human
 * sender mentions legacy join targets directly —
 * the human is not gated by the barrier. Conditional outgoing edges take
 * exactly one branch, selected by the sender's `ROUTE: <label>` line
 * (see the file header); join gating still applies to that target.
 */
export function applyGraphFlow(input: ApplyFlowInput): ApplyFlowResult {
  const mentions = input.mentions ? [...input.mentions] : [];
  const unchanged = (): ApplyFlowResult => ({
    text: input.text,
    mentions,
    applied: false,
  });

  const graph = input.graph;
  if (!graph?.nodes.length) return unchanged();
  const node = senderNode(input.sender, graph);
  if (!node) return unchanged();

  const prior = input.priorMessages ?? [];
  let targets = outgoingNodes(graph, node.id);
  let limitNote: string | undefined;

  // Conditional branch: exactly one outgoing edge is taken, selected by
  // the sender's final `ROUTE: <label>` line; missing/unrecognized labels
  // take the `else` edge. `maxRounds` caps repeated non-`else` routes to
  // a bot target since the last human message — beyond the cap, `else`.
  const conditional = outgoingEdges(graph, node.id).filter(
    (edge) => edge.condition !== undefined,
  );
  if (conditional.length) {
    const label = parseRouteLabel(input.text);
    let selected =
      conditional.find((edge) => edge.condition === label) ??
      conditional.find((edge) => edge.condition === 'else');
    if (
      selected &&
      label &&
      selected.condition === label &&
      label !== 'else' &&
      node.kind === 'bot' &&
      node.maxRounds !== undefined &&
      graph.nodes.find((candidate) => candidate.id === selected!.to)?.kind === 'bot' &&
      routeRoundsSinceHuman(prior, node.id, label) >= node.maxRounds
    ) {
      selected = conditional.find((edge) => edge.condition === 'else') ?? selected;
      limitNote = `(${label} limit reached)`;
    }
    const target = selected
      ? graph.nodes.find((candidate) => candidate.id === selected.to)
      : undefined;
    targets = target ? [target] : [];
  }

  // Summary: an aggregator speaking after its join completed addresses
  // everyone except the bots it collected from. For a dispatcher that is
  // its own aggregator that clears peer mentions; for Collect's Reviewer
  // the remaining target is the human.
  if (node.kind === 'bot' && node.join === 'all') {
    const sources = incomingBotIds(graph, node.id);
    if (sources.length) {
      const spoken = spokenSince(prior, node.id);
      if (sources.every((id) => spoken.has(id))) {
        targets = targets.filter((target) => !sources.includes(target.id));
      }
    }
  }

  // System Joiner targets never receive a direct mention: the worker
  // reply stays quiet, and a completed join speaks through the returned
  // system message instead.
  let systemMessage: FlowSystemMessage | undefined;
  for (const target of targets) {
    if (target.kind !== 'system' || target.systemOp !== 'join') continue;
    systemMessage ??= buildJoinSystemMessage(graph, target, input, prior);
  }
  targets = targets.filter((target) => target.kind !== 'system');

  targets = targets.filter((target) => {
    if (target.kind !== 'bot' || target.join !== 'all') return true;
    if (input.sender.kind !== 'bot') return true;
    const sources = incomingBotIds(graph, target.id);
    if (!sources.length) return true;
    const spoken = spokenSince(prior, target.id);
    // Already counted in this round — only the completing reply mentions
    // the aggregator, so it wakes exactly once.
    if (spoken.has(input.sender.id)) return false;
    return sources.every((id) => id === input.sender.id || spoken.has(id));
  });

  if (!targets.length) {
    const cleared = clearPeerMentions(input);
    return systemMessage ? { ...cleared, systemMessage } : cleared;
  }

  const stripped = tidy(stripAnnotated(input.text, () => true));
  const body = limitNote
    ? stripped
      ? `${stripped}\n\n${limitNote}`
      : limitNote
    : stripped;
  const placed = placeMentions(body, mentionsForTargets(targets, input.members));
  const result: ApplyFlowResult = {
    text: placed.text,
    mentions: placed.mentions,
    applied: true,
  };
  if (systemMessage) result.systemMessage = systemMessage;
  return result;
}
