import type { MessageMention } from './mentions.js';
import { mentionsFromMessage, parseAnnotatedMentions } from './mentions.js';

/**
 * Flow graphs. A room stores only a flow id (or none). It does not keep run
 * state, and it does not decide mentions.
 *
 * Every flow is a graph: bot nodes, one optional human node, directed
 * edges. Mentions on a send are exactly the sender's outgoing targets on
 * that graph, with one exception — a bot node marked `join: 'all'` is an
 * aggregator. It is mentioned only by the reply that completes its join:
 * every bot with an edge into it has replied since it last spoke. Earlier
 * replies clear peer mentions and wake nobody. When the aggregator then
 * speaks, that message is its summary: it addresses its outgoing targets
 * except the bots it collected from, so a dispatcher that is its own
 * aggregator does not fan out again until its next message.
 *
 * Chain and Collect are seeded graphs (below), not special code. This
 * does not decide whether a bot replies.
 */

/** Seeded Chain flow id. The flow itself is `CHAIN_FLOW_GRAPH`. */
export const CHAIN_FLOW_ID = 'flow_seed_chain';

/** Seeded Collect flow id. The flow itself is `COLLECT_FLOW_GRAPH`. */
export const COLLECT_FLOW_ID = 'flow_seed_collect';

/** Node id of the single human participant. Bot nodes use the bot id. */
export const HUMAN_NODE_ID = 'human';

export interface FlowNode {
  id: string;
  kind: 'bot' | 'human';
  /**
   * Aggregator (bot nodes only): mentioned only once every bot with an
   * edge into this node has replied since this node last spoke. Absent
   * means the node reacts to each sender immediately.
   */
  join?: 'all';
}

export interface FlowEdge {
  from: string;
  to: string;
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

/**
 * Seeded Collect graph, one phase per bot:
 * human → Dispatcher → Survey / Researcher → Reviewer → human.
 * Only Reviewer is the aggregator (`join: 'all'`): worker replies stay
 * quiet until both have replied, the last one mentions Reviewer, and
 * Reviewer's summary mentions the human. Bot ids are the historical
 * seed ids (dispatch / survey / review) plus researcher; display names
 * come from each bot process on register.
 */
export const COLLECT_FLOW_GRAPH: FlowGraph = {
  nodes: [
    { id: HUMAN_NODE_ID, kind: 'human' },
    { id: 'bot_seed_dispatch', kind: 'bot' },
    { id: 'bot_seed_survey', kind: 'bot' },
    { id: 'bot_seed_researcher', kind: 'bot' },
    { id: 'bot_seed_review', kind: 'bot', join: 'all' },
  ],
  edges: [
    { from: HUMAN_NODE_ID, to: 'bot_seed_dispatch' },
    { from: 'bot_seed_dispatch', to: 'bot_seed_survey' },
    { from: 'bot_seed_dispatch', to: 'bot_seed_researcher' },
    { from: 'bot_seed_survey', to: 'bot_seed_review' },
    { from: 'bot_seed_researcher', to: 'bot_seed_review' },
    { from: 'bot_seed_review', to: HUMAN_NODE_ID },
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
      return { ok: false, message: 'each node needs an id and kind bot or human' };
    }
    const id = item.id.trim();
    if (!id) {
      return { ok: false, message: 'each node needs an id and kind bot or human' };
    }
    if (item.kind !== 'bot' && item.kind !== 'human') {
      return { ok: false, message: 'each node needs an id and kind bot or human' };
    }
    if (item.join !== undefined && (item.kind !== 'bot' || item.join !== 'all')) {
      return { ok: false, message: 'only a bot node can join, and join must be all' };
    }
    if (item.kind === 'human') {
      if (human) return { ok: false, message: 'a flow can have only one human node' };
      if (id !== HUMAN_NODE_ID) {
        return { ok: false, message: 'the human node id must be human' };
      }
      human = true;
    } else if (id === HUMAN_NODE_ID) {
      return { ok: false, message: 'a bot node cannot use the human id' };
    }
    if (nodeIds.has(id)) {
      return { ok: false, message: 'a flow cannot repeat a node' };
    }
    nodeIds.add(id);
    const node: FlowNode = { id, kind: item.kind };
    if (item.join === 'all') node.join = 'all';
    nodes.push(node);
  }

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
    const key = `${from}\0${to}`;
    if (seenEdges.has(key)) return { ok: false, message: 'duplicate edge' };
    seenEdges.add(key);
    edges.push({ from, to });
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
 * Run a flow graph. Mentions are exactly this sender's outgoing targets
 * on the graph saved for this flow. No outgoing edges clears peer
 * mentions. A user sender matches the human node; a bot sender matches
 * that bot id; a sender with no node is unchanged.
 *
 * Join targets are mentioned only by the reply that completes the join
 * (see the file header). A human sender mentions join targets directly —
 * the human is not gated by the barrier.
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

  if (!targets.length) return clearPeerMentions(input);

  const body = tidy(stripAnnotated(input.text, () => true));
  const placed = placeMentions(body, mentionsForTargets(targets, input.members));
  return { text: placed.text, mentions: placed.mentions, applied: true };
}
