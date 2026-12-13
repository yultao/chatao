import type { MessageMention } from './mentions.js';
import { mentionedBotIds, mentionsFromMessage, parseAnnotatedMentions } from './mentions.js';

/**
 * Flow code. A room stores only a flow id (or none). It does not keep run
 * state, and it does not decide mentions.
 *
 * Each flow implementation rewrites mentions itself:
 * - `chain` — linear handoff Brief → Outline → Compose → Polish. Polish is
 *   last and clears peer mentions; that reply is the summary the human sees.
 * - `collect` — recomputes, from messages already stored, whether every bot
 *   named on a fan-out has replied. It does not read a graph.
 * - `graph` — this code reads the graph saved on that flow (fan-out, join,
 *   edges back) and mentions the sender's outgoing targets.
 *
 * None of these paths live on the room. This does not decide whether a bot replies.
 */

/** Built-in Chain flow. Its code, not a stored graph, rewrites mentions. */
export const CHAIN_FLOW_ID = 'flow_seed_chain';

/** Built-in Collect flow. Its code, not a stored graph, rewrites mentions. */
export const COLLECT_FLOW_ID = 'flow_seed_collect';

/** Fixed Chain order. The chain implementation does not read edges. */
export const CHAIN_BOT_IDS = [
  'bot_seed_brief',
  'bot_seed_outline',
  'bot_seed_compose',
  'bot_seed_polish',
] as const;

export type FlowImpl = 'chain' | 'graph' | 'collect';

/** Chain and collect rewrite mentions in code. A stored graph does not. */
export function isCodeDefinedFlow(impl: FlowImpl): boolean {
  return impl === 'chain' || impl === 'collect';
}

/** Node id of the single human participant. Bot nodes use the bot id. */
export const HUMAN_NODE_ID = 'human';

export interface FlowNode {
  id: string;
  kind: 'bot' | 'human';
}

export interface FlowEdge {
  from: string;
  to: string;
}

export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export interface FlowMember {
  id: string;
  kind: string;
  displayName?: string;
}

/** One message already stored in the room. Collect reads these; chain and graph do not. */
export interface FlowTranscriptMessage {
  sender: { id: string; kind: string };
  text?: string;
  mentions?: readonly MessageMention[];
}

export interface ApplyFlowInput {
  sender: { id: string; kind: string };
  /** Graph-flow code reads this. Chain and collect ignore it. */
  graph?: FlowGraph | null;
  text: string;
  /** Model mentions already resolved for this send (structured + annotated). */
  mentions?: readonly MessageMention[];
  /** Roster used to label targets. Human targets expand to user members. */
  members?: readonly FlowMember[];
  /**
   * Messages already stored, oldest first. Collect recomputes who has replied
   * from this. Chain and graph ignore it. The room does not store this list.
   */
  priorMessages?: readonly FlowTranscriptMessage[];
}

export interface ApplyFlowResult {
  text: string;
  mentions: MessageMention[];
  /** True when this flow's code replaced mentions or cleared peer mentions. */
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
    nodes.push({ id, kind: item.kind });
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

function unchangedResult(
  text: string,
  mentions: readonly MessageMention[] | undefined,
): ApplyFlowResult {
  return { text, mentions: mentions ? [...mentions] : [], applied: false };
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
 * Chain flow code. Linear handoff Brief → Outline → Compose → Polish.
 * Polish is last: it clears peer mentions, and that reply is the summary the
 * human sees. A stored graph is not consulted. Senders outside that order are
 * unchanged.
 */
export function applyChainFlow(input: ApplyFlowInput): ApplyFlowResult {
  if (input.sender.kind !== 'bot') return unchangedResult(input.text, input.mentions);
  const index = (CHAIN_BOT_IDS as readonly string[]).indexOf(input.sender.id);
  if (index < 0) return unchangedResult(input.text, input.mentions);
  if (index === CHAIN_BOT_IDS.length - 1) return clearPeerMentions(input);

  const nextId = CHAIN_BOT_IDS[index + 1]!;
  const body = tidy(stripAnnotated(input.text, () => true));
  const placed = placeMentions(
    body,
    mentionsForTargets([{ id: nextId, kind: 'bot' }], input.members),
  );
  return { text: placed.text, mentions: placed.mentions, applied: true };
}

function directedBotIds(message: FlowTranscriptMessage): string[] {
  return mentionedBotIds(
    mentionsFromMessage({
      ...(message.text !== undefined ? { text: message.text } : {}),
      ...(message.mentions ? { mentions: message.mentions } : {}),
    }),
  ).filter((id) => id !== message.sender.id);
}

interface FanOut {
  index: number;
  collectorId: string;
  expected: string[];
}

/** Latest bot message that names at least two other bots. Bare @Name does not count. */
function latestFanOut(prior: readonly FlowTranscriptMessage[]): FanOut | undefined {
  for (let index = prior.length - 1; index >= 0; index--) {
    const message = prior[index];
    if (!message || message.sender.kind !== 'bot') continue;
    const expected = directedBotIds(message);
    if (expected.length < 2) continue;
    return { index, collectorId: message.sender.id, expected };
  }
  return undefined;
}

function fanOutProgress(
  prior: readonly FlowTranscriptMessage[],
  fanOut: FanOut,
): { returned: Set<string>; summarized: boolean } {
  const expected = new Set(fanOut.expected);
  const returned = new Set<string>();
  let summarized = false;
  for (let index = fanOut.index + 1; index < prior.length; index++) {
    const message = prior[index];
    if (!message || message.sender.kind !== 'bot') continue;
    if (expected.has(message.sender.id)) returned.add(message.sender.id);
    if (message.sender.id === fanOut.collectorId && returned.size === expected.size) {
      summarized = true;
    }
  }
  return { returned, summarized };
}

/** Last fan-out reply wakes the dispatcher. User and room mentions stay. */
function mentionCollector(input: ApplyFlowInput, collectorId: string): ApplyFlowResult {
  if (collectorId === input.sender.id) return clearPeerMentions(input);
  const body = tidy(stripAnnotated(input.text, (mention) => mention.kind === 'bot'));
  const kept = withoutRanges((input.mentions ?? []).filter((mention) => mention.kind !== 'bot'));
  const placed = placeMentions(
    body,
    mentionsForTargets([{ id: collectorId, kind: 'bot' }], input.members),
  );
  return {
    text: placed.text,
    mentions: mentionsFromMessage({
      text: placed.text,
      mentions: [...kept, ...placed.mentions],
    }),
    applied: true,
  };
}

/**
 * Collect flow code. Who has replied is recomputed from `priorMessages`.
 * A dispatcher reply that names several other bots stands (fan-out).
 * A named bot's reply clears peer mentions until every named bot has replied;
 * the reply that completes that set mentions the dispatcher.
 * The dispatcher's following reply clears peer mentions so the summary is for
 * the human. A later dispatcher reply can fan out again. A stored graph is ignored.
 */
export function applyCollectFlow(input: ApplyFlowInput): ApplyFlowResult {
  if (input.sender.kind !== 'bot') return unchangedResult(input.text, input.mentions);
  const prior = input.priorMessages ?? [];
  const fanOut = latestFanOut(prior);
  if (!fanOut) return unchangedResult(input.text, input.mentions);
  const { returned, summarized } = fanOutProgress(prior, fanOut);
  if (summarized) return unchangedResult(input.text, input.mentions);

  const expected = new Set(fanOut.expected);
  if (expected.has(input.sender.id)) {
    const stillWaiting = fanOut.expected.some((id) => id !== input.sender.id && !returned.has(id));
    if (stillWaiting || returned.has(input.sender.id)) return clearPeerMentions(input);
    return mentionCollector(input, fanOut.collectorId);
  }

  if (input.sender.id === fanOut.collectorId && returned.size === expected.size) {
    return clearPeerMentions(input);
  }
  return unchangedResult(input.text, input.mentions);
}

/**
 * Graph flow code. Mentions are exactly this sender's outgoing targets on
 * the graph saved for this flow. No outgoing edges clears peer mentions.
 * A user sender matches the human node. A bot sender matches that bot id.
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

  const targets = outgoingNodes(graph, node.id);
  if (!targets.length) return clearPeerMentions(input);

  const body = tidy(stripAnnotated(input.text, () => true));
  const placed = placeMentions(body, mentionsForTargets(targets, input.members));
  return { text: placed.text, mentions: placed.mentions, applied: true };
}

/**
 * Run one flow's own code. `impl` selects the implementation.
 * Chain and collect ignore `graph`.
 */
export function runFlow(input: ApplyFlowInput & { impl: FlowImpl }): ApplyFlowResult {
  if (input.impl === 'chain') return applyChainFlow(input);
  if (input.impl === 'collect') return applyCollectFlow(input);
  return applyGraphFlow(input);
}
