import {
  emptyFlowGraph,
  isCodeDefinedFlow,
  parseStoredFlowGraph,
  runFlow,
  validateFlowGraph,
  type ApplyFlowInput,
  type ApplyFlowResult,
  type FlowGraph,
  type FlowImpl,
} from '@chatao/protocol';
import { getDb } from '../db/index.js';
import { row, rows } from '../db/sql.js';
import { newId, nowIso } from '../util/ids.js';
import { getBotById } from './bots.js';

export interface FlowRow {
  id: string;
  name: string;
  /** Which flow code rewrites mentions. The room never reads this to pick edges. */
  impl: FlowImpl;
  /** Read only when `impl` is `graph`. Chain and collect ignore it. */
  graph: FlowGraph;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type FlowGraphInput =
  | { ok: true; graph: FlowGraph }
  | { ok: false; message: string };

function mapFlow(raw: Record<string, unknown> | undefined): FlowRow | undefined {
  if (!raw) return undefined;
  return {
    id: String(raw.id),
    name: String(raw.name),
    impl: raw.impl === 'chain' || raw.impl === 'collect' ? raw.impl : 'graph',
    graph: parseStoredFlowGraph(raw.graph_json),
    created_by: String(raw.created_by),
    created_at: String(raw.created_at),
    updated_at: String(raw.updated_at),
  };
}

export function listFlows(): FlowRow[] {
  return rows<Record<string, unknown>>(
    getDb().prepare(`SELECT * FROM flows ORDER BY created_at ASC`).all(),
  )
    .map((item) => mapFlow(item)!)
    .filter(Boolean);
}

export function getFlowById(id: string): FlowRow | undefined {
  return mapFlow(
    getDb().prepare(`SELECT * FROM flows WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined,
  );
}

/**
 * Graph from a client. Structure is checked here, and every bot node must
 * already exist. An empty graph is valid.
 */
export function parseFlowGraphInput(raw: unknown): FlowGraphInput {
  const parsed = validateFlowGraph(raw);
  if (!parsed.ok) return parsed;
  for (const node of parsed.graph.nodes) {
    if (node.kind === 'bot' && !getBotById(node.id)) {
      return { ok: false, message: `unknown bot ${node.id}` };
    }
  }
  return parsed;
}

export function createFlow(input: {
  name: string;
  graph: FlowGraph;
  createdBy: string;
  id?: string;
  impl?: FlowImpl;
}): FlowRow {
  const id = input.id ?? newId('flow');
  const now = nowIso();
  const name = input.name.trim();
  const impl = input.impl ?? 'graph';
  getDb()
    .prepare(
      `INSERT INTO flows (id, name, impl, graph_json, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, name, impl, JSON.stringify(input.graph), input.createdBy, now, now);
  return getFlowById(id)!;
}

export function updateFlow(
  id: string,
  input: { name?: string; graph?: FlowGraph },
): FlowRow | undefined {
  const existing = getFlowById(id);
  if (!existing) return undefined;
  const name = input.name !== undefined ? input.name.trim() : existing.name;
  if (!name) return undefined;
  if (isCodeDefinedFlow(existing.impl)) {
    if (input.graph) return undefined;
    getDb()
      .prepare(`UPDATE flows SET name = ?, updated_at = ? WHERE id = ?`)
      .run(name, nowIso(), id);
    return getFlowById(id);
  }
  const graph = input.graph ?? existing.graph;
  getDb()
    .prepare(
      `UPDATE flows SET name = ?, impl = 'graph', graph_json = ?, updated_at = ? WHERE id = ?`,
    )
    .run(name, JSON.stringify(graph), nowIso(), id);
  return getFlowById(id)!;
}

/** Delete a flow. Rooms that used it keep working with no flow. */
export function deleteFlow(id: string): boolean {
  const existing = getFlowById(id);
  if (!existing) return false;
  const result = getDb().prepare(`DELETE FROM flows WHERE id = ?`).run(id);
  return Number(result.changes ?? 0) > 0;
}

/** Insert or overwrite a known flow (local-dev seed). */
export function upsertFlow(input: {
  id: string;
  name: string;
  impl: FlowImpl;
  graph: FlowGraph;
  createdBy: string;
}): FlowRow {
  const existing = getFlowById(input.id);
  const now = nowIso();
  const graphJson = JSON.stringify(input.graph);
  if (!existing) {
    return createFlow(input);
  }
  getDb()
    .prepare(
      `UPDATE flows
       SET name = ?, impl = ?, graph_json = ?, created_by = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(input.name.trim(), input.impl, graphJson, input.createdBy, now, input.id);
  return getFlowById(input.id)!;
}

/**
 * Run the assigned flow's code. Missing flow → model mentions stand.
 * The caller does not inspect edges or steps.
 */
export function rewriteWithFlow(
  flowId: string,
  input: ApplyFlowInput,
): { text: string; mentions: ApplyFlowResult['mentions'] } {
  const flow = getFlowById(flowId);
  if (!flow) return { text: input.text, mentions: input.mentions ? [...input.mentions] : [] };
  const result = runFlow({
    impl: flow.impl,
    graph: flow.impl === 'graph' ? flow.graph : emptyFlowGraph(),
    sender: input.sender,
    text: input.text,
    ...(input.mentions ? { mentions: input.mentions } : {}),
    ...(input.members ? { members: input.members } : {}),
    ...(input.priorMessages ? { priorMessages: input.priorMessages } : {}),
  });
  return { text: result.text, mentions: result.mentions };
}
