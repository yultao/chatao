import { MarkerType, type Edge, type Node } from '@xyflow/react';
import type { FlowDecisionRule, FlowEdge, FlowNode } from '@chatao/protocol';

/**
 * Pure conversion + layout for the canvas flow editor. The draft graph in
 * FlowsPage (FlowNode[] / FlowEdge[]) stays the single source of truth;
 * these functions only project it to React Flow shapes and compute
 * positions for nodes that do not carry one yet.
 */

export interface FlowCanvasNodeData extends Record<string, unknown> {
  label: string;
  kind: 'bot' | 'human' | 'system';
  systemOp?: 'join' | 'decision';
  /** Decisioner branch rules (systemOp 'decision' only). */
  rules?: FlowDecisionRule[];
  join?: 'all';
  maxRounds?: number;
  /**
   * True when this bot's outgoing edges are conditional (legacy ROUTE
   * branch point). A Decisioner node is a branch point by systemOp.
   */
  decision?: boolean;
}

export type FlowCanvasNode = Node<FlowCanvasNodeData, 'flowNode'>;

export interface FlowCanvasEdgeData extends Record<string, unknown> {
  /** Index into the draft edges array; the edge's identity while editing. */
  index: number;
  condition?: string;
  /** Perpendicular lane offset (px) separating parallel edges. */
  laneOffset: number;
  /** How many edges share this unordered node pair. */
  parallelCount: number;
}

export type FlowCanvasEdge = Edge<FlowCanvasEdgeData, 'flowEdge'>;

export const NODE_WIDTH = 184;
export const NODE_HEIGHT = 64;
export const LAYER_GAP_X = 330;
export const LAYER_GAP_Y = 176;
/** Vertical separation between parallel edges sharing a node pair. */
export const EDGE_LANE_GAP = 44;

/**
 * A sender branches when it chooses among labelled outgoing edges:
 * a Decisioner (by rules) or a bot whose outgoing edges are conditional
 * (legacy ROUTE). Only a branching sender's outbound edges carry a
 * condition; edges from Human, a Joiner, or a plain bot never do.
 */
export function isBranchingSender(
  node: FlowNode | undefined,
  edges: FlowEdge[],
): boolean {
  if (!node) return false;
  if (node.kind === 'system') return node.systemOp === 'decision';
  if (node.kind !== 'bot') return false;
  return edges.some((edge) => edge.from === node.id && edge.condition);
}

export function conditionApplicable(
  fromId: string,
  nodes: FlowNode[],
  edges: FlowEdge[],
): boolean {
  return isBranchingSender(
    nodes.find((node) => node.id === fromId),
    edges,
  );
}

/**
 * Max rounds only caps a branching sender that can loop back to a bot
 * (e.g. Decisioner --[revise]--> Worker). Plain bots and branch points
 * whose conditional edges only reach Human have nothing to cap.
 */
export function maxRoundsApplicable(
  node: FlowNode,
  nodes: FlowNode[],
  edges: FlowEdge[],
): boolean {
  if (!isBranchingSender(node, edges)) return false;
  return edges.some(
    (edge) =>
      edge.from === node.id &&
      edge.condition &&
      edge.condition !== 'else' &&
      nodes.find((item) => item.id === edge.to)?.kind === 'bot',
  );
}

export function canvasEdgeId(index: number): string {
  return `edge-${index}`;
}

export function edgeIndexFromCanvasId(id: string): number | null {
  const match = /^edge-(\d+)$/.exec(id);
  return match ? Number(match[1]) : null;
}

/**
 * Deterministic layered layout for positionless nodes: BFS layers from
 * roots (human first, then indegree-0 nodes in graph order), following
 * edges only into unvisited nodes, so back-edges (Check revise loop,
 * Reviewer → human) never create extra layers or loop forever.
 * Disconnected leftovers start new components below.
 */
export function layoutFlowGraph(
  nodes: FlowNode[],
  edges: FlowEdge[],
): Map<string, { x: number; y: number }> {
  const ids = new Set(nodes.map((node) => node.id));
  const outgoing = new Map<string, string[]>();
  const indegree = new Map<string, number>(nodes.map((node) => [node.id, 0]));
  for (const edge of edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) continue;
    const list = outgoing.get(edge.from) ?? [];
    list.push(edge.to);
    outgoing.set(edge.from, list);
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  }

  const layer = new Map<string, number>();
  const order: string[] = [];
  const visitFrom = (root: string) => {
    if (layer.has(root)) return;
    layer.set(root, 0);
    const queue = [root];
    while (queue.length) {
      const id = queue.shift()!;
      order.push(id);
      for (const next of outgoing.get(id) ?? []) {
        if (layer.has(next)) continue;
        layer.set(next, (layer.get(id) ?? 0) + 1);
        queue.push(next);
      }
    }
  };

  const human = nodes.find((node) => node.kind === 'human');
  if (human) visitFrom(human.id);
  for (const node of nodes) {
    if ((indegree.get(node.id) ?? 0) === 0) visitFrom(node.id);
  }
  for (const node of nodes) visitFrom(node.id);

  const byLayer = new Map<number, string[]>();
  for (const id of order) {
    const key = layer.get(id) ?? 0;
    const list = byLayer.get(key) ?? [];
    list.push(id);
    byLayer.set(key, list);
  }

  const positions = new Map<string, { x: number; y: number }>();
  for (const [key, list] of byLayer) {
    list.forEach((id, index) => {
      positions.set(id, {
        x: key * LAYER_GAP_X,
        y: (index - (list.length - 1) / 2) * LAYER_GAP_Y,
      });
    });
  }
  return positions;
}

/** A free spot for a newly added node: right of / below existing nodes. */
export function nextFreePosition(nodes: FlowNode[]): { x: number; y: number } {
  const taken = nodes
    .map((node) => node.position)
    .filter((position): position is { x: number; y: number } => Boolean(position));
  if (!taken.length) return { x: 0, y: nodes.length * LAYER_GAP_Y };
  const maxX = Math.max(...taken.map((position) => position.x));
  const sameColumn = taken.filter((position) => position.x === maxX);
  const maxY = Math.max(...sameColumn.map((position) => position.y));
  return { x: maxX, y: maxY + LAYER_GAP_Y };
}

export function graphToCanvasNodes(
  nodes: FlowNode[],
  edges: FlowEdge[],
  labelFor: (node: FlowNode) => string,
  selectedId: string | null,
): FlowCanvasNode[] {
  const layout = layoutFlowGraph(nodes, edges);
  const decisionIds = new Set(
    edges.filter((edge) => edge.condition).map((edge) => edge.from),
  );
  return nodes.map((node) => ({
    id: node.id,
    type: 'flowNode' as const,
    position: node.position ?? layout.get(node.id) ?? { x: 0, y: 0 },
    selected: node.id === selectedId,
    deletable: node.kind !== 'human',
    draggable: true,
    connectable: true,
    selectable: true,
    data: {
      label: labelFor(node),
      kind: node.kind,
      ...(node.systemOp ? { systemOp: node.systemOp } : {}),
      ...(node.rules ? { rules: node.rules } : {}),
      ...(node.join ? { join: node.join } : {}),
      ...(node.maxRounds !== undefined ? { maxRounds: node.maxRounds } : {}),
      ...(node.kind === 'bot' && decisionIds.has(node.id)
        ? { decision: true }
        : {}),
    },
  }));
}

/**
 * Lane offsets for edges grouped by unordered node pair, so parallel
 * edges (Decisioner --[pass]--> Human and Decisioner --[else]--> Human) and
 * opposite-direction pairs get distinct paths instead of overlapping.
 * Offsets are centered on 0 and signed relative to each edge's own
 * direction of travel.
 */
export function edgeLaneOffsets(edges: FlowEdge[]): number[] {
  const groups = new Map<string, number[]>();
  edges.forEach((edge, index) => {
    const key = [edge.from, edge.to].sort().join('\u0000');
    const list = groups.get(key) ?? [];
    list.push(index);
    groups.set(key, list);
  });
  const offsets = new Array<number>(edges.length).fill(0);
  for (const list of groups.values()) {
    list.forEach((edgeIndex, lane) => {
      const edge = edges[edgeIndex];
      const centered = (lane - (list.length - 1) / 2) * EDGE_LANE_GAP;
      // Flip for edges travelling against the canonical pair order so
      // opposite-direction edges separate instead of crossing lanes.
      const canonical = [edge.from, edge.to].sort()[0] === edge.from;
      offsets[edgeIndex] = canonical ? centered : -centered;
    });
  }
  return offsets;
}

export function graphToCanvasEdges(
  edges: FlowEdge[],
  selectedIndex: number | null,
): FlowCanvasEdge[] {
  const lanes = edgeLaneOffsets(edges);
  const pairCounts = new Map<string, number>();
  for (const edge of edges) {
    const key = [edge.from, edge.to].sort().join('\u0000');
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
  }
  return edges.map((edge, index) => ({
    id: canvasEdgeId(index),
    source: edge.from,
    target: edge.to,
    type: 'flowEdge' as const,
    selected: index === selectedIndex,
    reconnectable: true,
    interactionWidth: 28,
    markerEnd: { type: MarkerType.ArrowClosed },
    ...(edge.condition ? { label: edge.condition } : {}),
    data: {
      index,
      laneOffset: lanes[index],
      parallelCount:
        pairCounts.get([edge.from, edge.to].sort().join('\u0000')) ?? 1,
      ...(edge.condition ? { condition: edge.condition } : {}),
    },
  }));
}

/**
 * Reconnect an edge endpoint (dragging the edge to another node).
 * Preserves the condition; rejects self-edges and exact duplicates.
 * Returns the new edges array, or null when the reconnect is invalid.
 */
export function reconnectFlowEdge(
  edges: FlowEdge[],
  index: number,
  source: string,
  target: string,
): FlowEdge[] | null {
  const current = edges[index];
  if (!current || !source || !target || source === target) return null;
  const candidate: FlowEdge = current.condition
    ? { from: source, to: target, condition: current.condition }
    : { from: source, to: target };
  const duplicate = edges.some(
    (edge, i) =>
      i !== index &&
      edge.from === candidate.from &&
      edge.to === candidate.to &&
      (edge.condition ?? '') === (candidate.condition ?? ''),
  );
  if (duplicate) return null;
  return edges.map((edge, i) => (i === index ? candidate : edge));
}

/**
 * Condition for an edge drawn on the canvas. A sender whose outgoing
 * edges are already conditional needs a fresh unique label (the user
 * renames it in the inspector); everyone else gets an unconditional edge.
 * A Decisioner's outgoing edges are always conditional, so its first
 * drawn edge is labelled too — pass, then revise, then else.
 */
export function conditionForNewEdge(
  edges: FlowEdge[],
  from: string,
  fromNode?: FlowNode,
): string | undefined {
  const outgoing = edges.filter((edge) => edge.from === from);
  const labels = new Set(outgoing.map((edge) => edge.condition));
  if (fromNode?.kind === 'system' && fromNode.systemOp === 'decision') {
    for (const label of ['pass', 'revise', 'else']) {
      if (!labels.has(label)) return label;
    }
  }
  if (!outgoing.some((edge) => edge.condition)) return undefined;
  if (!labels.has('branch')) return 'branch';
  for (let n = 2; ; n++) {
    if (!labels.has(`branch${n}`)) return `branch${n}`;
  }
}

export function isDuplicateEdge(
  edges: FlowEdge[],
  candidate: FlowEdge,
): boolean {
  return edges.some(
    (edge) =>
      edge.from === candidate.from &&
      edge.to === candidate.to &&
      (edge.condition ?? '') === (candidate.condition ?? ''),
  );
}
