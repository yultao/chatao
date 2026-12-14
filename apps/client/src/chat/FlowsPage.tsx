import { useEffect, useMemo, useState } from 'react';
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
  Typography,
} from '@mui/material';
import { HUMAN_NODE_ID, type FlowEdge, type FlowNode } from '@chatao/protocol';
import { api } from '../api/http';
import type { BotListItem, Flow } from '../api/types';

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
  const bot = bots.find((item) => item.id === node.id);
  const name = bot?.displayName?.trim();
  if (name && name !== node.id) return name;
  return node.id;
}

function flowSummary(flow: Flow): string {
  const { nodes, edges } = flow.graph;
  const joins = nodes.filter((node) => node.join === 'all').length;
  const base = `${nodes.length} nodes · ${edges.length} edges`;
  return joins ? `${base} · ${joins} join` : base;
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const canEdit = Boolean(
    selected && (selected.created_by === viewerId || viewerIsAdmin),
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
    setError(null);
    setConfirmDelete(false);
  }, [selected?.id, selected?.updated_at]);

  const availableBots = useMemo(
    () => bots.filter((bot) => !nodes.some((node) => node.id === bot.id)),
    [bots, nodes],
  );
  const hasHuman = nodes.some((node) => node.kind === 'human');
  const edgeExists = edges.some((edge) => edge.from === edgeFrom && edge.to === edgeTo);
  const canAddEdge = Boolean(edgeFrom && edgeTo && edgeFrom !== edgeTo && !edgeExists);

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
      await api.updateFlow(selected.id, { name: trimmed, graph: { nodes, edges } });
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
    setNodes((prev) => [...prev, { id: addBotId, kind: 'bot' }]);
    setAddBotId('');
  }

  function addHuman() {
    if (hasHuman) return;
    setNodes((prev) => [...prev, { id: HUMAN_NODE_ID, kind: 'human' }]);
  }

  function removeNode(id: string) {
    setNodes((prev) => prev.filter((node) => node.id !== id));
    setEdges((prev) => prev.filter((edge) => edge.from !== id && edge.to !== id));
    if (edgeFrom === id) setEdgeFrom('');
    if (edgeTo === id) setEdgeTo('');
  }

  function toggleJoin(id: string, join: boolean) {
    setNodes((prev) =>
      prev.map((node) => {
        if (node.id !== id || node.kind !== 'bot') return node;
        const next: FlowNode = { id: node.id, kind: node.kind };
        if (join) next.join = 'all';
        return next;
      }),
    );
  }

  function addEdge() {
    if (!canAddEdge) return;
    setEdges((prev) => [...prev, { from: edgeFrom, to: edgeTo }]);
  }

  function removeEdge(from: string, to: string) {
    setEdges((prev) => prev.filter((edge) => edge.from !== from || edge.to !== to));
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
          <Stack spacing={2.5} sx={{ maxWidth: 720 }}>
            {error ? <Alert severity="error">{error}</Alert> : null}
            {!canEdit ? (
              <Alert severity="info">Only the flow creator or an admin can edit this flow.</Alert>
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
                disabled={!canEdit || busy || !name.trim()}
                onClick={() => void saveFlow()}
                sx={{ flexShrink: 0, mt: { sm: 0.5 } }}
              >
                Save
              </Button>
            </Stack>

            <Box>
              <Typography variant="subtitle2">Nodes</Typography>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                Bots and one human. Removing a node removes its edges. A join bot is
                mentioned only after every bot with an edge into it has replied.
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
                      </Typography>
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
                </Stack>
              ) : null}
            </Box>

            <Box>
              <Typography variant="subtitle2">Edges</Typography>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                One node can point at several others. An edge can point back.
              </Typography>
              <Stack spacing={0.75}>
                {edges.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    No edges
                  </Typography>
                ) : (
                  edges.map((edge) => {
                    const from = nodes.find((node) => node.id === edge.from);
                    const to = nodes.find((node) => node.id === edge.to);
                    return (
                      <Stack key={`${edge.from}->${edge.to}`} direction="row" spacing={1} alignItems="center">
                        <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}>
                          {from ? nodeLabel(from, bots) : edge.from} → {to ? nodeLabel(to, bots) : edge.to}
                        </Typography>
                        <Button
                          size="small"
                          disabled={!canEdit || busy}
                          onClick={() => removeEdge(edge.from, edge.to)}
                        >
                          Remove
                        </Button>
                      </Stack>
                    );
                  })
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
