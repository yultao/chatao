import { useCallback, useEffect, useMemo, useState } from 'react';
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
  type FlowEdge,
  type FlowNode,
} from '@chatao/protocol';
import { api } from '../api/http';
import type { BotListItem, Flow } from '../api/types';
import { FlowCanvas, type FlowSelection } from './FlowCanvas';
import { nextFreePosition } from './flowCanvasModel';

type Props = {
  flows: Flow[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onChanged: () => Promise<void>;
  viewerId: string;
  viewerIsAdmin: boolean;
  onBack?: () => void;
};

function nodeLabel(node: FlowNode, bots: BotListItem[]): string {
  if (node.kind === 'human') return 'Human';
  if (node.kind === 'system') return 'Join';
  const bot = bots.find((item) => item.id === node.id);
  const name = bot?.displayName?.trim();
  if (name && name !== node.id) return name;
  return node.id;
}

function flowSummary(flow: Flow): string {
  const { nodes, edges } = flow.graph;
  const joins = nodes.filter(
    (node) => node.join === 'all' || node.kind === 'system',
  ).length;
  const branches = edges.filter((edge) => edge.condition).length;
  const parts = [`${nodes.length} nodes`, `${edges.length} edges`];
  if (joins) parts.push(`${joins} join`);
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

export function FlowsPage({
  flows,
  selectedId,
  onSelect,
  onChanged,
  viewerId,
  viewerIsAdmin,
  onBack,
}: Props) {
  const selected = flows.find((flow) => flow.id === selectedId) ?? null;
  const [bots, setBots] = useState<BotListItem[]>([]);
  const [name, setName] = useState('');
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

  useEffect(() => {
    setName(selected?.name ?? '');
    setNodes(selected?.graph.nodes ?? []);
    setEdges(selected?.graph.edges ?? []);
    setAddBotId('');
    setEdgeFrom('');
    setEdgeTo('');
    setEdgeCondition('');
    setError(null);
    setConfirmDelete(false);
    setSelection(null);
  }, [selected?.id, selected?.updated_at]);

  const availableBots = useMemo(
    () => bots.filter((bot) => !nodes.some((node) => node.id === bot.id)),
    [bots, nodes],
  );
  const hasHuman = nodes.some((node) => node.kind === 'human');
  const newCondition = edgeCondition.trim().toLowerCase();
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

  async function createFlow() {
    setBusy(true);
    setError(null);
    try {
      const { flow } = await api.createFlow({
        name: 'New flow',
        graph: { nodes: [], edges: [] },
      });
      await onChanged();
      onSelect(flow.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create flow');
    } finally {
      setBusy(false);
    }
  }

  async function saveFlow() {
    if (!selected || !canEdit) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Flow name is required');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const graph = { nodes, edges: normalizedEdges };
      await api.updateFlow(selected.id, { name: trimmed, graph });
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save flow');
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
        if (node.id !== id || node.kind !== 'bot') return node;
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
        display: 'flex',
        flexDirection: { xs: 'column', md: 'row' },
        bgcolor: 'background.paper',
      }}
    >
      <Box
        sx={{
          width: { xs: '100%', md: 280 },
          flexShrink: 0,
          borderRight: { md: '1px solid' },
          borderBottom: { xs: '1px solid', md: 'none' },
          borderColor: 'divider',
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
          maxHeight: { xs: 220, md: 'none' },
        }}
      >
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1.5 }}>
          <Typography variant="h6">Flows</Typography>
          <Button size="small" variant="contained" disabled={busy} onClick={() => void createFlow()}>
            New flow
          </Button>
        </Stack>
        <List dense sx={{ flex: 1, minHeight: 0, overflow: 'auto', px: 1 }}>
          {flows.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ px: 1, py: 1 }}>
              No flows yet.
            </Typography>
          ) : (
            flows.map((flow) => (
              <ListItemButton
                key={flow.id}
                selected={flow.id === selectedId}
                onClick={() => onSelect(flow.id)}
                sx={{ borderRadius: 1, mb: 0.5 }}
              >
                <ListItemText
                  primary={flow.name}
                  secondary={flowSummary(flow)}
                  primaryTypographyProps={{ noWrap: true, fontWeight: flow.id === selectedId ? 700 : 500 }}
                />
              </ListItemButton>
            ))
          )}
        </List>
        {onBack ? (
          <Box sx={{ px: 2, py: 1.5 }}>
            <Button size="small" onClick={onBack}>
              Back to rooms
            </Button>
          </Box>
        ) : null}
      </Box>

      <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'auto', p: 2.5 }}>
        {!selected ? (
          <Typography color="text.secondary">Create a flow or select one to edit.</Typography>
        ) : (
          <Stack spacing={2.5} sx={{ maxWidth: view === 'canvas' ? 1120 : 720 }}>
            {error ? <Alert severity="error">{error}</Alert> : null}
            {!canEdit ? (
              <Alert severity="info">Only the flow creator or an admin can edit this flow.</Alert>
            ) : null}
            {canEdit && !validation.ok ? (
              <Alert severity="warning">{validation.message}</Alert>
            ) : null}

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'flex-start' }}>
              <TextField
                label="Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!canEdit || busy}
                fullWidth
              />
              <Button
                variant="contained"
                disabled={!canEdit || busy || !name.trim() || !validation.ok}
                onClick={() => void saveFlow()}
                sx={{ flexShrink: 0, mt: { sm: 0.5 } }}
              >
                Save
              </Button>
            </Stack>

            <Stack direction="row" alignItems="center" spacing={1.5}>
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
                  </Stack>
                ) : null}
              </>
            ) : (
              <>

            <Box>
              <Typography variant="subtitle2">Nodes</Typography>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                Bots, one human, and optional system Joiner nodes. Removing a node
                removes its edges. A Joiner waits for every bot with an edge into
                it, then bundles their replies into one system message to its
                single outgoing target. A legacy join bot is mentioned only after
                every bot with an edge into it has replied.
                Max rounds caps how many times a bot may take the same conditional
                route to another bot per human message (empty = no cap).
              </Typography>
              <Stack spacing={0.75}>
                {nodes.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    No nodes
                  </Typography>
                ) : (
                  nodes.map((node) => (
                    <Stack key={node.id} direction="row" spacing={1} alignItems="center">
                      <Typography variant="body2" sx={{ flex: 1, minWidth: 0, wordBreak: 'break-all' }}>
                        {nodeLabel(node, bots)}
                        {node.kind === 'system' ? ' (system)' : ''}
                      </Typography>
                      {node.kind === 'bot' ? (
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
                      {node.kind === 'bot' ? (
                        <FormControlLabel
                          control={
                            <Checkbox
                              size="small"
                              checked={node.join === 'all'}
                              disabled={!canEdit || busy}
                              onChange={(e) => toggleJoin(node.id, e.target.checked)}
                            />
                          }
                          label="Join"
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
                </Stack>
              ) : null}
            </Box>

            <Box>
              <Typography variant="subtitle2">Edges</Typography>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                One node can point at several others. An edge can point back. A
                condition label makes the edge conditional: a bot's outgoing edges
                are all conditional or all unconditional, labels are unique, one
                must be else, and the bot selects a branch by ending its message
                with ROUTE: label (missing/unrecognized takes else).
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
                      <TextField
                        size="small"
                        label="Condition"
                        placeholder="unconditional"
                        value={edge.condition ?? ''}
                        disabled={!canEdit || busy}
                        onChange={(e) => setEdgeConditionAt(index, e.target.value)}
                        sx={{ width: 150, flexShrink: 0 }}
                      />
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
                    <TextField
                      size="small"
                      label="Condition"
                      placeholder="optional"
                      value={edgeCondition}
                      disabled={busy}
                      onChange={(e) => setEdgeCondition(e.target.value)}
                      sx={{ width: 150, flexShrink: 0 }}
                    />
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

            {canEdit ? (
              !confirmDelete ? (
                <Button
                  color="error"
                  disabled={busy}
                  onClick={() => setConfirmDelete(true)}
                  sx={{ alignSelf: 'flex-start' }}
                >
                  Delete flow…
                </Button>
              ) : (
                <Stack spacing={1}>
                  <Alert severity="warning">
                    Delete “{selected.name}”? Rooms using it will have no flow.
                  </Alert>
                  <Stack direction="row" spacing={1}>
                    <Button color="error" variant="contained" disabled={busy} onClick={() => void removeFlow()}>
                      Delete permanently
                    </Button>
                    <Button disabled={busy} onClick={() => setConfirmDelete(false)}>
                      Cancel
                    </Button>
                  </Stack>
                </Stack>
              )
            ) : null}
          </Stack>
        )}
      </Box>
    </Box>
  );
}
