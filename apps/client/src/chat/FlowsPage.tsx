import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControl,
  FormControlLabel,
  InputLabel,
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Select,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import {
  HUMAN_NODE_ID,
  validateFlowGraph,
  type FlowDecisionRule,
  type FlowEdge,
  type FlowNode,
} from '@chatao/protocol';
import { api } from '../api/http';
import type { BotListItem, Flow, FlowGraph } from '../api/types';
import { DetailHeader } from './DetailHeader';
import { FlowGraphIcon } from './sidebarIcons';
import { FlowCanvas, type FlowSelection } from './FlowCanvas';
import {
  conditionApplicable,
  maxRoundsApplicable,
  nextFreePosition,
} from './flowCanvasModel';
import {
  SidebarHeaderButton,
  SidebarSection,
  sidebarFieldSx,
  sidebarItemSx,
  sidebarSecondarySx,
} from './SidebarSection';

type Props = {
  flows: Flow[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onChanged: () => Promise<void>;
  viewerId: string;
  viewerIsAdmin: boolean;
};

function nodeLabel(node: FlowNode, bots: BotListItem[]): string {
  if (node.kind === 'human') return 'Human';
  if (node.kind === 'system') {
    return node.systemOp === 'decision' ? 'Decisioner' : 'Joiner';
  }
  const bot = bots.find((item) => item.id === node.id);
  const name = bot?.displayName?.trim();
  if (name && name !== node.id) return name;
  return node.id;
}

function flowSummary(flow: Flow): string {
  const { nodes, edges } = flow.graph;
  const joiners = nodes.filter(
    (node) =>
      node.join === 'all' ||
      (node.kind === 'system' && node.systemOp === 'join'),
  ).length;
  const decisioners = nodes.filter(
    (node) => node.kind === 'system' && node.systemOp === 'decision',
  ).length;
  const branches = edges.filter((edge) => edge.condition).length;
  const parts = [`${nodes.length} nodes`, `${edges.length} edges`];
  if (joiners) parts.push(`${joiners} joiner`);
  if (decisioners) parts.push(`${decisioners} decisioner`);
  if (branches) parts.push(`${branches} conditional`);
  return parts.join(' · ');
}

function edgeSummary(edge: FlowEdge, nodes: FlowNode[], bots: BotListItem[]): string {
  const from = nodes.find((node) => node.id === edge.from);
  const to = nodes.find((node) => node.id === edge.to);
  const fromLabel = from ? nodeLabel(from, bots) : edge.from;
  const toLabel = to ? nodeLabel(to, bots) : edge.to;
  return edge.condition
    ? `${fromLabel} --[${edge.condition}]--> ${toLabel}`
    : `${fromLabel} → ${toLabel}`;
}

/** Key-order-insensitive stringify for draft-vs-saved graph comparison. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries
      .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function normalizeGraph(graph: FlowGraph): FlowGraph {
  return {
    nodes: graph.nodes,
    edges: graph.edges.map((edge) => {
      const condition = edge.condition?.trim().toLowerCase();
      return condition
        ? { from: edge.from, to: edge.to, condition }
        : { from: edge.from, to: edge.to };
    }),
  };
}

function graphEquals(a: FlowGraph, b: FlowGraph): boolean {
  return stableStringify(normalizeGraph(a)) === stableStringify(normalizeGraph(b));
}

export function FlowsPage({
  flows,
  selectedId,
  onSelect,
  onChanged,
  viewerId,
  viewerIsAdmin,
}: Props) {
  const selected = flows.find((flow) => flow.id === selectedId) ?? null;
  const [bots, setBots] = useState<BotListItem[]>([]);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [nodes, setNodes] = useState<FlowNode[]>([]);
  const [edges, setEdges] = useState<FlowEdge[]>([]);
  const [addBotId, setAddBotId] = useState('');
  const [edgeFrom, setEdgeFrom] = useState('');
  const [edgeTo, setEdgeTo] = useState('');
  const [edgeCondition, setEdgeCondition] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [view, setView] = useState<'canvas' | 'table'>('canvas');
  const [selection, setSelection] = useState<FlowSelection>(null);

  const canEdit = Boolean(
    selected && (selected.created_by === viewerId || viewerIsAdmin),
  );

  const labelFor = useCallback(
    (node: FlowNode) => nodeLabel(node, bots),
    [bots],
  );

  useEffect(() => {
    let cancelled = false;
    void api
      .listBots()
      .then(({ bots: list }) => {
        if (!cancelled) setBots(list);
      })
      .catch(() => {
        if (!cancelled) setBots([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Draft as of the latest render, for the refresh guard below.
  const draftRef = useRef<FlowGraph>({ nodes: [], edges: [] });
  const prevSelectedRef = useRef<{
    id: string;
    updated_at: string;
    graph: FlowGraph;
  } | null>(null);

  useEffect(() => {
    const prev = prevSelectedRef.current;
    prevSelectedRef.current = selected
      ? { id: selected.id, updated_at: selected.updated_at, graph: selected.graph }
      : null;
    if (!selected || prev?.id !== selected.id) {
      setNodes(selected?.graph.nodes ?? []);
      setEdges(selected?.graph.edges ?? []);
      setAddBotId('');
      setEdgeFrom('');
      setEdgeTo('');
      setEdgeCondition('');
      setError(null);
      setRenaming(false);
      setConfirmDelete(false);
      setSelection(null);
      return;
    }
    if (prev.updated_at !== selected.updated_at) {
      // Refresh after save/rename/external edit: resync the draft only when
      // it still matches the previously saved graph, so a rename (or an
      // external change) never silently discards unsaved draft edits.
      if (graphEquals(draftRef.current, prev.graph)) {
        setNodes(selected.graph.nodes);
        setEdges(selected.graph.edges);
      }
    }
  }, [selected?.id, selected?.updated_at]);

  const availableBots = useMemo(
    () => bots.filter((bot) => !nodes.some((node) => node.id === bot.id)),
    [bots, nodes],
  );
  const hasHuman = nodes.some((node) => node.kind === 'human');
  const newEdgeSender = nodes.find((node) => node.id === edgeFrom);
  const newCondition =
    newEdgeSender?.kind === 'bot' || newEdgeSender?.systemOp === 'decision'
      ? edgeCondition.trim().toLowerCase()
      : '';
  const edgeExists = edges.some(
    (edge) =>
      edge.from === edgeFrom &&
      edge.to === edgeTo &&
      (edge.condition ?? '') === newCondition,
  );
  const canAddEdge = Boolean(edgeFrom && edgeTo && edgeFrom !== edgeTo && !edgeExists);
  const normalizedEdges = useMemo(
    () =>
      edges.map((edge) => {
        const condition = edge.condition?.trim().toLowerCase();
        return condition
          ? { from: edge.from, to: edge.to, condition }
          : { from: edge.from, to: edge.to };
      }),
    [edges],
  );
  const validation = useMemo(
    () => validateFlowGraph({ nodes, edges: normalizedEdges }),
    [nodes, normalizedEdges],
  );
  draftRef.current = { nodes, edges: normalizedEdges };
  const dirty = Boolean(
    selected && !graphEquals({ nodes, edges: normalizedEdges }, selected.graph),
  );

  async function saveFlow() {
    if (!selected || !canEdit) return;
    setBusy(true);
    setError(null);
    try {
      const graph = { nodes, edges: normalizedEdges };
      await api.updateFlow(selected.id, { name: selected.name, graph });
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save flow');
    } finally {
      setBusy(false);
    }
  }

  function startRename() {
    if (!selected) return;
    setRenameValue(selected.name);
    setRenaming(true);
  }

  async function renameFlow(e: FormEvent) {
    e.preventDefault();
    if (!selected || !canEdit || !renameValue.trim()) return;
    setBusy(true);
    setError(null);
    try {
      // Rename against the saved graph, never the unsaved draft.
      await api.updateFlow(selected.id, {
        name: renameValue.trim(),
        graph: selected.graph,
      });
      setRenaming(false);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename flow');
    } finally {
      setBusy(false);
    }
  }

  async function removeFlow() {
    if (!selected || !canEdit) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteFlow(selected.id);
      setConfirmDelete(false);
      onSelect(null);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete flow');
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  }

  function addBot() {
    if (!addBotId || nodes.some((node) => node.id === addBotId)) return;
    setNodes((prev) => [
      ...prev,
      { id: addBotId, kind: 'bot', position: nextFreePosition(prev) },
    ]);
    setAddBotId('');
  }

  function addJoiner() {
    setNodes((prev) => {
      let n = 1;
      while (prev.some((node) => node.id === `sys_join_${n}`)) n++;
      return [
        ...prev,
        {
          id: `sys_join_${n}`,
          kind: 'system' as const,
          systemOp: 'join' as const,
          position: nextFreePosition(prev),
        },
      ];
    });
  }

  function addDecisioner() {
    setNodes((prev) => {
      let n = 1;
      while (prev.some((node) => node.id === `sys_decision_${n}`)) n++;
      return [
        ...prev,
        {
          id: `sys_decision_${n}`,
          kind: 'system' as const,
          systemOp: 'decision' as const,
          rules: [{ label: 'pass', expression: 'verdict == "PASS"' }],
          position: nextFreePosition(prev),
        },
      ];
    });
  }

  function addHuman() {
    if (hasHuman) return;
    setNodes((prev) => [
      ...prev,
      { id: HUMAN_NODE_ID, kind: 'human', position: nextFreePosition(prev) },
    ]);
  }

  function removeNode(id: string) {
    if (selection?.type === 'node' && selection.id === id) setSelection(null);
    setNodes((prev) => prev.filter((node) => node.id !== id));
    setEdges((prev) => prev.filter((edge) => edge.from !== id && edge.to !== id));
    if (edgeFrom === id) setEdgeFrom('');
    if (edgeTo === id) setEdgeTo('');
  }

  function toggleJoin(id: string, join: boolean) {
    setNodes((prev) =>
      prev.map((node) => {
        if (node.id !== id || node.kind !== 'bot') return node;
        const next: FlowNode = { ...node };
        if (join) next.join = 'all';
        else delete next.join;
        return next;
      }),
    );
  }

  function setMaxRounds(id: string, raw: string) {
    setNodes((prev) =>
      prev.map((node) => {
        if (
          node.id !== id ||
          (node.kind !== 'bot' &&
            !(node.kind === 'system' && node.systemOp === 'decision'))
        ) {
          return node;
        }
        const next: FlowNode = { ...node };
        if (!raw.trim()) {
          delete next.maxRounds;
          return next;
        }
        const value = Number(raw);
        if (Number.isInteger(value) && value >= 1) next.maxRounds = value;
        return next;
      }),
    );
  }

  function setRules(id: string, rules: FlowDecisionRule[]) {
    setNodes((prev) =>
      prev.map((node) =>
        node.id === id &&
        node.kind === 'system' &&
        node.systemOp === 'decision'
          ? { ...node, rules }
          : node,
      ),
    );
  }

  function addEdge() {
    if (!canAddEdge) return;
    const edge: FlowEdge = newCondition
      ? { from: edgeFrom, to: edgeTo, condition: newCondition }
      : { from: edgeFrom, to: edgeTo };
    setEdges((prev) => [...prev, edge]);
    setEdgeCondition('');
  }

  function setEdgeConditionAt(index: number, condition: string) {
    setEdges((prev) =>
      prev.map((edge, i) => {
        if (i !== index) return edge;
        const next: FlowEdge = { from: edge.from, to: edge.to };
        if (condition) next.condition = condition;
        return next;
      }),
    );
  }

  function removeEdgeAt(index: number) {
    setEdges((prev) => prev.filter((_, i) => i !== index));
    setSelection((prev) => {
      if (prev?.type !== 'edge') return prev;
      if (prev.index === index) return null;
      return prev.index > index ? { type: 'edge', index: prev.index - 1 } : prev;
    });
  }

  return (
    <Box
      sx={{
        height: '100%',
        minHeight: 0,
        minWidth: 0,
        overflow: 'auto',
        p: 2.5,
        bgcolor: 'background.paper',
      }}
    >
        {!selected ? (
          <Typography color="text.secondary">Select a flow, or create one with New in the FLOWS section.</Typography>
        ) : (
          <Stack spacing={2.5} sx={{ width: '100%' }}>
            {error ? <Alert severity="error">{error}</Alert> : null}
            {!canEdit ? (
              <Alert severity="info">Only the flow creator or an admin can edit this flow.</Alert>
            ) : null}
            {canEdit && !validation.ok ? (
              <Alert severity="warning">{validation.message}</Alert>
            ) : null}

            <DetailHeader
              name={selected.name}
              id={selected.id}
              renameLabel="Name"
              canEdit={canEdit}
              busy={busy}
              renaming={renaming}
              renameValue={renameValue}
              onRenameValueChange={setRenameValue}
              onStartRename={startRename}
              onCancelRename={() => setRenaming(false)}
              onSubmitRename={(e) => void renameFlow(e)}
              confirmDelete={confirmDelete}
              onConfirmDeleteChange={setConfirmDelete}
              onDelete={() => void removeFlow()}
              deleteTitle="Delete flow?"
              deleteBody={
                <>
                  Delete{' '}
                  <Box component="span" fontWeight={700}>
                    {selected.name}
                  </Box>
                  ? Rooms using it will have no flow.
                </>
              }
            />

            <Stack
              direction="row"
              alignItems="center"
              spacing={1.5}
              flexWrap="wrap"
              useFlexGap
            >
              <ToggleButtonGroup
                size="small"
                exclusive
                value={view}
                onChange={(_, next: 'canvas' | 'table' | null) => {
                  if (next) setView(next);
                }}
                aria-label="Flow editor view"
              >
                <ToggleButton value="canvas">Canvas</ToggleButton>
                <ToggleButton value="table">Table</ToggleButton>
              </ToggleButtonGroup>
              <Typography variant="caption" color="text.secondary">
                Both views edit the same draft; Save applies either.
              </Typography>
              {canEdit ? (
                <>
                  <Box sx={{ flex: 1 }} />
                  {dirty ? (
                    <Stack direction="row" alignItems="center" spacing={0.75}>
                      <Box
                        sx={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          bgcolor: 'warning.main',
                        }}
                      />
                      <Typography variant="caption" color="text.secondary">
                        Unsaved
                      </Typography>
                    </Stack>
                  ) : null}
                  <Button
                    size="small"
                    variant="contained"
                    disabled={busy || !dirty || !validation.ok}
                    onClick={() => void saveFlow()}
                    sx={{ flexShrink: 0 }}
                  >
                    Save flow
                  </Button>
                </>
              ) : null}
            </Stack>

            {view === 'canvas' ? (
              <>
                <FlowCanvas
                  key={selected.id}
                  nodes={nodes}
                  edges={edges}
                  labelFor={labelFor}
                  canEdit={canEdit && !busy}
                  selection={selection}
                  onSelectionChange={setSelection}
                  onNodesChange={setNodes}
                  onEdgesChange={setEdges}
                  onRemoveNode={removeNode}
                  onToggleJoin={toggleJoin}
                  onSetMaxRounds={setMaxRounds}
                  onSetRules={setRules}
                  onSetEdgeCondition={setEdgeConditionAt}
                  onRemoveEdge={removeEdgeAt}
                />
                {canEdit ? (
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                    <FormControl size="small" disabled={busy || availableBots.length === 0} sx={{ flex: 1, minWidth: 0 }}>
                      <InputLabel id="flow-canvas-add-bot-label" shrink>
                        Add bot
                      </InputLabel>
                      <Select
                        labelId="flow-canvas-add-bot-label"
                        label="Add bot"
                        value={addBotId}
                        displayEmpty
                        notched
                        onChange={(e) => setAddBotId(e.target.value)}
                      >
                        <MenuItem value="">
                          <em>{availableBots.length ? 'Choose a bot' : 'No bots left'}</em>
                        </MenuItem>
                        {availableBots.map((bot) => (
                          <MenuItem key={bot.id} value={bot.id}>
                            {bot.displayName?.trim() || bot.id}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                    <Button variant="outlined" disabled={busy || !addBotId} onClick={addBot}>
                      Add bot
                    </Button>
                    <Button variant="outlined" disabled={busy || hasHuman} onClick={addHuman}>
                      Add human
                    </Button>
                    <Button variant="outlined" disabled={busy} onClick={addJoiner}>
                      Add Joiner
                    </Button>
                    <Button variant="outlined" disabled={busy} onClick={addDecisioner}>
                      Add Decisioner
                    </Button>
                  </Stack>
                ) : null}
              </>
            ) : (
              <>

            <Box>
              <Typography variant="subtitle2">Nodes</Typography>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                Bots, one human, and optional system Joiner/Decisioner nodes.
                Removing a node removes its edges. A Joiner waits for every bot
                with an edge into it, then bundles their replies into one system
                message to its single outgoing target (which may be a
                Decisioner). A Decisioner takes one inbound edge and branches on
                its rules over the upstream output; each non-else edge label
                needs one rule and an else edge is required. Aggregation is a
                system Joiner's job; a bot carrying the legacy wait-for-all
                flag shows a checkbox only so it can be turned off. Max rounds appears only on a branching node that can loop
                back to a bot (e.g. Decisioner revise), capping that route
                per human message (empty = no cap).
              </Typography>
              <Stack spacing={0.75}>
                {nodes.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    No nodes
                  </Typography>
                ) : (
                  nodes.map((node) => (
                    <Stack key={node.id} spacing={0.75}>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="body2" sx={{ flex: 1, minWidth: 0, wordBreak: 'break-all' }}>
                          {nodeLabel(node, bots)}
                          {node.kind === 'system'
                            ? node.systemOp === 'decision'
                              ? ' (system Decisioner)'
                              : ' (system Joiner)'
                            : ''}
                        </Typography>
                        {maxRoundsApplicable(node, nodes, edges) ? (
                          <TextField
                            size="small"
                            type="number"
                            label="Max rounds"
                            value={node.maxRounds ?? ''}
                            disabled={!canEdit || busy}
                            onChange={(e) => setMaxRounds(node.id, e.target.value)}
                            inputProps={{ min: 1, step: 1 }}
                            sx={{ width: 112, flexShrink: 0 }}
                          />
                        ) : null}
                        {node.kind === 'bot' && node.join === 'all' ? (
                          <FormControlLabel
                            control={
                              <Checkbox
                                size="small"
                                checked={node.join === 'all'}
                                disabled={!canEdit || busy}
                                onChange={(e) => toggleJoin(node.id, e.target.checked)}
                              />
                            }
                            label="Wait for all inbound"
                            slotProps={{ typography: { variant: 'body2' } }}
                            sx={{ mr: 0 }}
                          />
                        ) : null}
                        <Button
                          size="small"
                          disabled={!canEdit || busy}
                          onClick={() => removeNode(node.id)}
                        >
                          Remove
                        </Button>
                      </Stack>
                      {node.kind === 'system' &&
                      node.systemOp === 'decision' ? (
                        <Stack spacing={0.75} sx={{ pl: 2 }}>
                          {(node.rules ?? []).map((rule, index) => (
                            <Stack
                              key={index}
                              direction="row"
                              spacing={1}
                              alignItems="center"
                            >
                              <TextField
                                size="small"
                                label="Rule label"
                                value={rule.label}
                                disabled={!canEdit || busy}
                                onChange={(e) =>
                                  setRules(
                                    node.id,
                                    (node.rules ?? []).map((item, i) =>
                                      i === index
                                        ? { ...item, label: e.target.value }
                                        : item,
                                    ),
                                  )
                                }
                                sx={{ width: 130, flexShrink: 0 }}
                              />
                              <TextField
                                size="small"
                                label="Expression"
                                value={rule.expression}
                                disabled={!canEdit || busy}
                                onChange={(e) =>
                                  setRules(
                                    node.id,
                                    (node.rules ?? []).map((item, i) =>
                                      i === index
                                        ? { ...item, expression: e.target.value }
                                        : item,
                                    ),
                                  )
                                }
                                sx={{ flex: 1, minWidth: 0 }}
                              />
                              <Button
                                size="small"
                                disabled={!canEdit || busy}
                                onClick={() =>
                                  setRules(
                                    node.id,
                                    (node.rules ?? []).filter(
                                      (_, i) => i !== index,
                                    ),
                                  )
                                }
                              >
                                Remove rule
                              </Button>
                            </Stack>
                          ))}
                          <Button
                            size="small"
                            variant="outlined"
                            disabled={!canEdit || busy}
                            sx={{ alignSelf: 'flex-start' }}
                            onClick={() => {
                              const rules = node.rules ?? [];
                              let label = 'branch';
                              for (
                                let n = 2;
                                rules.some((rule) => rule.label === label);
                                n++
                              ) {
                                label = `branch${n}`;
                              }
                              setRules(node.id, [
                                ...rules,
                                { label, expression: 'verdict == "PASS"' },
                              ]);
                            }}
                          >
                            Add rule
                          </Button>
                          <Typography variant="caption" color="text.secondary">
                            Each non-else edge label needs exactly one rule;
                            an else edge is required.
                          </Typography>
                        </Stack>
                      ) : null}
                    </Stack>
                  ))
                )}
              </Stack>
              {canEdit ? (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1.25 }}>
                  <FormControl size="small" disabled={busy || availableBots.length === 0} sx={{ flex: 1, minWidth: 0 }}>
                    <InputLabel id="flow-add-bot-label" shrink>
                      Add bot
                    </InputLabel>
                    <Select
                      labelId="flow-add-bot-label"
                      label="Add bot"
                      value={addBotId}
                      displayEmpty
                      notched
                      onChange={(e) => setAddBotId(e.target.value)}
                    >
                      <MenuItem value="">
                        <em>{availableBots.length ? 'Choose a bot' : 'No bots left'}</em>
                      </MenuItem>
                      {availableBots.map((bot) => (
                        <MenuItem key={bot.id} value={bot.id}>
                          {bot.displayName?.trim() || bot.id}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                  <Button variant="outlined" disabled={busy || !addBotId} onClick={addBot}>
                    Add bot
                  </Button>
                  <Button variant="outlined" disabled={busy || hasHuman} onClick={addHuman}>
                    Add human
                  </Button>
                  <Button variant="outlined" disabled={busy} onClick={addJoiner}>
                    Add Joiner
                  </Button>
                  <Button variant="outlined" disabled={busy} onClick={addDecisioner}>
                    Add Decisioner
                  </Button>
                </Stack>
              ) : null}
            </Box>

            <Box>
              <Typography variant="subtitle2">Edges</Typography>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                One node can point at several others. An edge can point back. A
                condition label makes the edge conditional: a bot's or
                Decisioner's outgoing edges are all conditional or all
                unconditional, labels are unique, and one must be else. A bot
                selects a branch by ending its message with ROUTE: label
                (missing/unrecognized takes else); a Decisioner selects by its
                rules. Edges from Human or a Joiner never have a condition.
                For a Decisioner, the condition is the branch label matched
                by a rule — e.g. pass when verdict == "PASS", revise when
                verdict == "FAIL"; else is the fallback when no rule matches
                (missing/invalid verdict, or the revise cap is reached).
              </Typography>
              <Stack spacing={0.75}>
                {edges.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    No edges
                  </Typography>
                ) : (
                  edges.map((edge, index) => (
                    <Stack
                      key={`${edge.from}->${edge.to}:${edge.condition ?? ''}:${index}`}
                      direction="row"
                      spacing={1}
                      alignItems="center"
                    >
                      <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}>
                        {edgeSummary(edge, nodes, bots)}
                      </Typography>
                      {conditionApplicable(edge.from, nodes, edges) ? (
                        <TextField
                          size="small"
                          label="Condition"
                          placeholder="branch label"
                          value={edge.condition ?? ''}
                          disabled={!canEdit || busy}
                          onChange={(e) =>
                            setEdgeConditionAt(index, e.target.value)
                          }
                          sx={{ width: 150, flexShrink: 0 }}
                        />
                      ) : null}
                      <Button
                        size="small"
                        disabled={!canEdit || busy}
                        onClick={() => removeEdgeAt(index)}
                      >
                        Remove
                      </Button>
                    </Stack>
                  ))
                )}
              </Stack>
              {canEdit ? (
                <Stack spacing={1} sx={{ mt: 1.25 }}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                    <FormControl size="small" disabled={busy || nodes.length < 2} sx={{ flex: 1, minWidth: 0 }}>
                      <InputLabel id="flow-edge-from-label">From</InputLabel>
                      <Select
                        labelId="flow-edge-from-label"
                        label="From"
                        value={edgeFrom}
                        onChange={(e) => setEdgeFrom(e.target.value)}
                      >
                        {nodes.map((node) => (
                          <MenuItem key={node.id} value={node.id}>
                            {nodeLabel(node, bots)}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                    <FormControl size="small" disabled={busy || nodes.length < 2} sx={{ flex: 1, minWidth: 0 }}>
                      <InputLabel id="flow-edge-to-label">To</InputLabel>
                      <Select
                        labelId="flow-edge-to-label"
                        label="To"
                        value={edgeTo}
                        onChange={(e) => setEdgeTo(e.target.value)}
                      >
                        {nodes.map((node) => (
                          <MenuItem key={node.id} value={node.id}>
                            {nodeLabel(node, bots)}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                    {nodes.find((node) => node.id === edgeFrom)?.kind ===
                      'bot' ||
                    nodes.find((node) => node.id === edgeFrom)?.systemOp ===
                      'decision' ? (
                      <TextField
                        size="small"
                        label="Condition"
                        placeholder="optional"
                        value={edgeCondition}
                        disabled={busy}
                        onChange={(e) => setEdgeCondition(e.target.value)}
                        sx={{ width: 150, flexShrink: 0 }}
                      />
                    ) : null}
                    <Button variant="outlined" disabled={busy || !canAddEdge} onClick={addEdge}>
                      Add edge
                    </Button>
                  </Stack>
                  {edgeFrom && edgeTo && edgeFrom === edgeTo ? (
                    <Typography variant="caption" color="text.secondary">
                      An edge cannot point at its own node.
                    </Typography>
                  ) : null}
                  {edgeExists ? (
                    <Typography variant="caption" color="text.secondary">
                      That edge is already on the flow.
                    </Typography>
                  ) : null}
                </Stack>
              ) : null}
            </Box>

              </>
            )}

          </Stack>
        )}
    </Box>
  );
}

/** FLOWS accordion section: header + inline create form + scrolling list. */
export function FlowList({
  flows,
  selectedId,
  onSelect,
  onChanged,
  expanded,
  onExpand,
}: {
  flows: Flow[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onChanged: () => Promise<void>;
  expanded: boolean;
  onExpand: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { flow } = await api.createFlow({
        name: name.trim(),
        graph: { nodes: [], edges: [] },
      });
      setName('');
      setCreating(false);
      await onChanged();
      onSelect(flow.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create flow');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SidebarSection
      label="Flows"
      expanded={expanded}
      onExpand={onExpand}
      headerActions={
        <SidebarHeaderButton onClick={() => setCreating((v) => !v)}>
          {creating ? 'Cancel' : 'New'}
        </SidebarHeaderButton>
      }
    >
      {creating ? (
        <Box component="form" onSubmit={submit} sx={{ px: 2, pb: 1.5, flexShrink: 0 }}>
          <TextField
            size="small"
            fullWidth
            placeholder="Flow name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            sx={sidebarFieldSx}
          />
          {error ? (
            <Typography variant="caption" color="error" display="block" sx={{ mb: 1 }}>
              {error}
            </Typography>
          ) : null}
          <Button
            type="submit"
            fullWidth
            variant="contained"
            disabled={busy || !name.trim()}
            size="small"
          >
            Create flow
          </Button>
        </Box>
      ) : null}
      <List dense disablePadding sx={{ flex: 1, minHeight: 0, overflow: 'auto', px: 1 }}>
        {flows.length === 0 ? (
          <Typography variant="body2" sx={{ px: 1.5, py: 2, opacity: 0.7 }}>
            No flows yet. Create one to start.
          </Typography>
        ) : (
          flows.map((flow) => (
            <ListItemButton
              key={flow.id}
              selected={flow.id === selectedId}
              onClick={() => onSelect(flow.id)}
              sx={{ ...sidebarItemSx, gap: 1 }}
            >
              <FlowGraphIcon graph={flow.graph} />
              <ListItemText
                primary={flow.name}
                secondary={flowSummary(flow)}
                primaryTypographyProps={{
                  noWrap: true,
                  fontWeight: flow.id === selectedId ? 600 : 500,
                }}
                secondaryTypographyProps={{ noWrap: true, sx: sidebarSecondarySx }}
              />
            </ListItemButton>
          ))
        )}
      </List>
    </SidebarSection>
  );
}
