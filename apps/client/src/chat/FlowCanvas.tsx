import { useCallback, useEffect } from 'react';
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type EdgeChange,
  type EdgeProps,
  type NodeChange,
  type NodeProps,
  type OnReconnect,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
  useTheme,
} from '@mui/material';
import type { FlowDecisionRule, FlowEdge, FlowNode } from '@chatao/protocol';
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  conditionApplicable,
  conditionForNewEdge,
  maxRoundsApplicable,
  edgeIndexFromCanvasId,
  graphToCanvasEdges,
  graphToCanvasNodes,
  isDuplicateEdge,
  reconnectFlowEdge,
  type FlowCanvasEdge,
  type FlowCanvasNode,
} from './flowCanvasModel';

export type FlowSelection =
  | { type: 'node'; id: string }
  | { type: 'edge'; index: number }
  | null;

type Props = {
  nodes: FlowNode[];
  edges: FlowEdge[];
  labelFor: (node: FlowNode) => string;
  canEdit: boolean;
  selection: FlowSelection;
  onSelectionChange: (selection: FlowSelection) => void;
  onNodesChange: (nodes: FlowNode[]) => void;
  onEdgesChange: (edges: FlowEdge[]) => void;
  onRemoveNode: (id: string) => void;
  onToggleJoin: (id: string, join: boolean) => void;
  onSetMaxRounds: (id: string, raw: string) => void;
  onSetRules: (id: string, rules: FlowDecisionRule[]) => void;
  onSetEdgeCondition: (index: number, condition: string) => void;
  onRemoveEdge: (index: number) => void;
};

const handleStyle = {
  width: 14,
  height: 14,
  border: '2px solid var(--xy-handle-border-color, #fff)',
};

function FlowNodeCard({ data, selected }: NodeProps<FlowCanvasNode>) {
  const theme = useTheme();
  const human = data.kind === 'human';
  const system = data.kind === 'system';
  const joiner = system && data.systemOp === 'join';
  const decisioner = system && data.systemOp === 'decision';
  const borderColor = selected
    ? theme.palette.primary.main
    : human || system
      ? theme.palette.primary.main
      : theme.palette.divider;

  if (decisioner) {
    // Decisioner: diamond card. Two clipped layers fake the border
    // (clip-path clips a real border); handles stay outside the clipped
    // layers at the diamond's left/right tips so they remain usable.
    const firstRule = data.rules?.[0];
    return (
      <Box
        sx={{
          width: NODE_WIDTH,
          height: 96,
          position: 'relative',
          cursor: 'grab',
          '&:active': { cursor: 'grabbing' },
        }}
      >
        <Handle type="target" position={Position.Left} style={handleStyle} />
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            clipPath: 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)',
            bgcolor: borderColor,
          }}
        />
        <Box
          sx={{
            position: 'absolute',
            inset: '2.5px',
            clipPath: 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)',
            bgcolor: theme.palette.action.hover,
          }}
        />
        <Stack
          spacing={0.25}
          alignItems="center"
          justifyContent="center"
          sx={{
            position: 'absolute',
            inset: 0,
            px: 4.5,
            textAlign: 'center',
            color: theme.palette.text.primary,
          }}
        >
          <Typography variant="body2" fontWeight={700} noWrap title={data.label}>
            {data.label}
          </Typography>
          {firstRule ? (
            <Typography
              variant="caption"
              color="text.secondary"
              noWrap
              title={`${firstRule.label}: ${firstRule.expression}`}
              sx={{ maxWidth: '100%' }}
            >
              {firstRule.label}: {firstRule.expression}
            </Typography>
          ) : null}
          {data.maxRounds !== undefined ? (
            <Typography variant="caption" color="text.secondary">
              max {data.maxRounds} rounds
            </Typography>
          ) : null}
        </Stack>
        <Handle type="source" position={Position.Right} style={handleStyle} />
      </Box>
    );
  }

  return (
    <Box
      sx={{
        width: NODE_WIDTH,
        minHeight: NODE_HEIGHT,
        px: 1.5,
        py: 1,
        borderRadius: 2,
        // System Joiner: double border, distinct from bot/human cards.
        border: joiner ? '4px double' : '2px solid',
        borderColor,
        bgcolor: human
          ? theme.palette.primary.main
          : system
            ? theme.palette.action.hover
            : theme.palette.background.paper,
        color: human
          ? theme.palette.primary.contrastText
          : theme.palette.text.primary,
        boxShadow: theme.shadows[2],
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        gap: 0.25,
        cursor: 'grab',
        '&:active': { cursor: 'grabbing' },
      }}
    >
      <Handle type="target" position={Position.Left} style={handleStyle} />
      <Typography variant="body2" fontWeight={700} noWrap title={data.label}>
        {data.label}
      </Typography>
      {joiner || data.decision || data.join === 'all' || data.maxRounds !== undefined ? (
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
          {joiner ? (
            <Typography
              variant="caption"
              sx={{
                px: 0.75,
                borderRadius: 999,
                bgcolor: theme.palette.primary.main,
                color: theme.palette.primary.contrastText,
                fontWeight: 700,
              }}
            >
              JOINER
            </Typography>
          ) : null}
          {data.decision ? (
            <Typography
              variant="caption"
              sx={{
                px: 0.75,
                borderRadius: 999,
                bgcolor: theme.palette.secondary.main,
                color: theme.palette.secondary.contrastText,
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.6,
              }}
            >
              <Box
                component="span"
                sx={{
                  width: 7,
                  height: 7,
                  bgcolor: 'currentColor',
                  transform: 'rotate(45deg)',
                  flexShrink: 0,
                }}
              />
              decision
            </Typography>
          ) : null}
          {data.join === 'all' ? (
            <Typography
              variant="caption"
              sx={{
                px: 0.75,
                borderRadius: 999,
                bgcolor: theme.palette.secondary.main,
                color: theme.palette.secondary.contrastText,
                fontWeight: 700,
              }}
            >
              waits for all
            </Typography>
          ) : null}
          {data.maxRounds !== undefined ? (
            <Typography
              variant="caption"
              sx={{
                px: 0.75,
                borderRadius: 999,
                bgcolor: theme.palette.secondary.main,
                color: theme.palette.secondary.contrastText,
                fontWeight: 700,
              }}
            >
              max {data.maxRounds} rounds
            </Typography>
          ) : null}
        </Stack>
      ) : null}
      <Handle type="source" position={Position.Right} style={handleStyle} />
    </Box>
  );
}

/**
 * Custom edge with lane routing: parallel edges (same node pair) are
 * offset perpendicular by their lane so paths and labels separate, and
 * back-edges (target left of source, e.g. Decisioner --[revise]--> Worker)
 * route below the nodes instead of cutting through them. Deeper loops
 * for longer spans keep Decisioner pass/else (to Human) clear of the
 * shorter revise loop (to Worker).
 */
function FlowEdgePath({
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  selected,
  style,
  markerEnd,
  label,
  interactionWidth,
}: EdgeProps<FlowCanvasEdge>) {
  const theme = useTheme();
  const lane = data?.laneOffset ?? 0;
  const isBackEdge = targetX < sourceX - 10;
  let c1x: number;
  let c1y: number;
  let c2x: number;
  let c2y: number;
  if (isBackEdge) {
    const depth = 88 + Math.min(96, Math.abs(targetX - sourceX) * 0.16) + lane;
    c1x = sourceX + 96;
    c1y = sourceY + depth;
    c2x = targetX - 96;
    c2y = targetY + depth;
  } else {
    const dx = Math.max(76, Math.abs(targetX - sourceX) * 0.45);
    c1x = sourceX + dx;
    c1y = sourceY + lane;
    c2x = targetX - dx;
    c2y = targetY + lane;
  }
  const path = `M ${sourceX},${sourceY} C ${c1x},${c1y} ${c2x},${c2y} ${targetX},${targetY}`;
  // Cubic midpoint (t = 0.5) for the label.
  const labelX = (sourceX + 3 * c1x + 3 * c2x + targetX) / 8;
  const labelY = (sourceY + 3 * c1y + 3 * c2y + targetY) / 8;
  return (
    <>
      <BaseEdge
        path={path}
        markerEnd={markerEnd}
        interactionWidth={interactionWidth ?? 28}
        style={{
          stroke: selected
            ? theme.palette.primary.main
            : theme.palette.text.secondary,
          strokeWidth: selected ? 3 : 1.75,
          ...style,
        }}
      />
      {label ? (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              background: theme.palette.background.paper,
              color: theme.palette.text.primary,
              border: `1px solid ${selected ? theme.palette.primary.main : theme.palette.divider}`,
              borderRadius: 999,
              padding: '1px 8px',
              fontSize: 11,
              fontWeight: 700,
              pointerEvents: 'none',
              whiteSpace: 'nowrap',
            }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

const nodeTypes = { flowNode: FlowNodeCard };
const edgeTypes = { flowEdge: FlowEdgePath };

function isTypingTarget(): boolean {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName.toLowerCase();
  return (
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    (active as HTMLElement).isContentEditable
  );
}

export function FlowCanvas({
  nodes,
  edges,
  labelFor,
  canEdit,
  selection,
  onSelectionChange,
  onNodesChange,
  onEdgesChange,
  onRemoveNode,
  onToggleJoin,
  onSetMaxRounds,
  onSetRules,
  onSetEdgeCondition,
  onRemoveEdge,
}: Props) {
  const theme = useTheme();

  // React Flow owns transient canvas state (drag position, measured
  // size, selection) locally; the draft graph in FlowsPage is updated
  // on drag stop / connect / reconnect / delete. Deriving nodes from
  // the draft on every render and dropping dimension changes reset
  // React Flow's drag state, which made nodes feel undraggable.
  const [rfNodes, setRfNodes, onRfNodesChange] =
    useNodesState<FlowCanvasNode>([]);
  const [rfEdges, setRfEdges, onRfEdgesChange] =
    useEdgesState<FlowCanvasEdge>([]);

  // Sync draft -> canvas (flow switch via key remount, table edits,
  // inspector edits, add/remove), preserving in-progress drag position
  // and measured dimensions for nodes that already exist on canvas.
  useEffect(() => {
    setRfNodes((prev) => {
      const prevById = new Map(prev.map((node) => [node.id, node]));
      const draftById = new Map(nodes.map((node) => [node.id, node]));
      return graphToCanvasNodes(
        nodes,
        edges,
        labelFor,
        selection?.type === 'node' ? selection.id : null,
      ).map((node) => {
        const old = prevById.get(node.id);
        if (!old) return { ...node, draggable: canEdit, connectable: canEdit };
        const draft = draftById.get(node.id);
        return {
          ...node,
          draggable: canEdit,
          connectable: canEdit,
          position:
            old.dragging || !draft?.position ? old.position : node.position,
          measured: old.measured,
          dragging: old.dragging,
        };
      });
    });
  }, [nodes, edges, labelFor, selection, canEdit, setRfNodes]);

  useEffect(() => {
    setRfEdges(
      graphToCanvasEdges(
        edges,
        selection?.type === 'edge' ? selection.index : null,
      ).map((edge) => ({ ...edge, reconnectable: canEdit })),
    );
  }, [edges, selection, canEdit, setRfEdges]);

  const handleNodesChange = useCallback(
    (changes: NodeChange<FlowCanvasNode>[]) => {
      onRfNodesChange(changes);
      for (const change of changes) {
        if (change.type === 'remove') {
          const node = nodes.find((item) => item.id === change.id);
          if (node && node.kind !== 'human') onRemoveNode(change.id);
        } else if (change.type === 'select' && change.selected) {
          onSelectionChange({ type: 'node', id: change.id });
        } else if (
          change.type === 'position' &&
          change.position &&
          change.dragging === false
        ) {
          const position = change.position;
          onNodesChange(
            nodes.map((node) =>
              node.id === change.id ? { ...node, position } : node,
            ),
          );
        }
      }
    },
    [nodes, onRfNodesChange, onNodesChange, onRemoveNode, onSelectionChange],
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange<FlowCanvasEdge>[]) => {
      onRfEdgesChange(changes);
      for (const change of changes) {
        if (change.type === 'remove') {
          const index = edgeIndexFromCanvasId(change.id);
          if (index !== null) onRemoveEdge(index);
        } else if (change.type === 'select' && change.selected) {
          const index = edgeIndexFromCanvasId(change.id);
          if (index !== null) onSelectionChange({ type: 'edge', index });
        }
      }
    },
    [onRfEdgesChange, onRemoveEdge, onSelectionChange],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      const { source, target } = connection;
      if (!canEdit || !source || !target || source === target) return;
      const condition = conditionForNewEdge(
        edges,
        source,
        nodes.find((node) => node.id === source),
      );
      const edge: FlowEdge = condition
        ? { from: source, to: target, condition }
        : { from: source, to: target };
      if (isDuplicateEdge(edges, edge)) return;
      onEdgesChange([...edges, edge]);
      onSelectionChange({ type: 'edge', index: edges.length });
    },
    [canEdit, edges, nodes, onEdgesChange, onSelectionChange],
  );

  // Dragging an existing edge's endpoint onto another node rewires it,
  // preserving its condition; self-edges and duplicates are rejected.
  const handleReconnect = useCallback<OnReconnect<FlowCanvasEdge>>(
    (oldEdge, newConnection) => {
      if (!canEdit) return;
      const index = edgeIndexFromCanvasId(oldEdge.id);
      const { source, target } = newConnection;
      if (index === null || !source || !target) return;
      const next = reconnectFlowEdge(edges, index, source, target);
      if (!next) return;
      onEdgesChange(next);
      onSelectionChange({ type: 'edge', index });
    },
    [canEdit, edges, onEdgesChange, onSelectionChange],
  );

  const selectedNode =
    selection?.type === 'node'
      ? nodes.find((node) => node.id === selection.id)
      : undefined;
  const selectedEdge =
    selection?.type === 'edge' ? edges[selection.index] : undefined;

  return (
    <Stack spacing={1.5}>
      <Box
        sx={{
          height: 620,
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: 2,
          overflow: 'hidden',
          bgcolor: 'background.default',
          // Edge reconnect anchors: hidden until the edge is hovered
          // or selected, then easy to grab.
          '& .react-flow__edgeupdater': {
            r: 10,
            fill: theme.palette.background.paper,
            stroke: theme.palette.primary.main,
            strokeWidth: 2,
            cursor: 'grab',
            opacity: 0,
            transition: 'opacity 120ms ease',
          },
          '& .react-flow__edge:hover .react-flow__edgeupdater, & .react-flow__edge.selected .react-flow__edgeupdater':
            {
              opacity: 1,
            },
          '& .react-flow__handle': { cursor: 'crosshair' },
        }}
      >
        <ReactFlow
          nodes={rfNodes}
          edges={rfEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onConnect={handleConnect}
          onReconnect={handleReconnect}
          isValidConnection={(connection) =>
            Boolean(
              connection.source &&
                connection.target &&
                connection.source !== connection.target,
            )
          }
          onPaneClick={() => onSelectionChange(null)}
          nodesDraggable={canEdit}
          nodesConnectable={canEdit}
          edgesReconnectable={canEdit}
          reconnectRadius={28}
          elementsSelectable
          deleteKeyCode={canEdit ? ['Backspace', 'Delete'] : null}
          onBeforeDelete={async () => !isTypingTarget()}
          fitView
          fitViewOptions={{ padding: 0.18, maxZoom: 1 }}
          minZoom={0.25}
          maxZoom={1.75}
          connectionLineStyle={{
            stroke: theme.palette.primary.main,
            strokeWidth: 2,
          }}
          colorMode={theme.palette.mode}
          proOptions={{ hideAttribution: false }}
        >
          <Background />
          <Controls />
          <MiniMap pannable zoomable />
        </ReactFlow>
      </Box>

      <Box
        sx={{
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: 2,
          p: 1.5,
          minHeight: 76,
        }}
      >
        {selectedNode ? (
          <Stack spacing={1.5}>
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1.5}
              alignItems={{ sm: 'center' }}
            >
              <Typography variant="subtitle2" sx={{ flex: 1, minWidth: 0 }}>
                {labelFor(selectedNode)}
                {selectedNode.kind === 'human' ? ' (human)' : ''}
                {selectedNode.kind === 'system' && selectedNode.systemOp === 'join'
                  ? ' (system Joiner — waits for all inbound bots, bundles replies)'
                  : ''}
                {selectedNode.kind === 'system' &&
                selectedNode.systemOp === 'decision'
                  ? ' (system Decisioner — branches on rules over the upstream output; an else edge is required)'
                  : ''}
              </Typography>
              {selectedNode.kind === 'bot' &&
              selectedNode.join === 'all' ? (
                <FormControlLabel
                  control={
                    <Checkbox
                      size="small"
                      checked={selectedNode.join === 'all'}
                      disabled={!canEdit}
                      onChange={(e) =>
                        onToggleJoin(selectedNode.id, e.target.checked)
                      }
                    />
                  }
                  label="Wait for all inbound"
                  slotProps={{ typography: { variant: 'body2' } }}
                />
              ) : null}
              {maxRoundsApplicable(selectedNode, nodes, edges) ? (
                <TextField
                  size="small"
                  type="number"
                  label="Max rounds"
                  value={selectedNode.maxRounds ?? ''}
                  disabled={!canEdit}
                  onChange={(e) => onSetMaxRounds(selectedNode.id, e.target.value)}
                  inputProps={{ min: 1, step: 1 }}
                  sx={{ width: 128 }}
                />
              ) : null}
              {selectedNode.kind !== 'human' ? (
                <Button
                  size="small"
                  color="error"
                  disabled={!canEdit}
                  onClick={() => {
                    onRemoveNode(selectedNode.id);
                    onSelectionChange(null);
                  }}
                >
                  Delete node
                </Button>
              ) : null}
            </Stack>
            {selectedNode.kind === 'system' &&
            selectedNode.systemOp === 'decision' ? (
              <Stack spacing={1}>
                <Typography variant="caption" color="text.secondary">
                  Rules run in order on the upstream output's last ```json
                  block plus its text; the first match takes that labelled
                  edge, no match takes else. Each non-else edge label needs
                  exactly one rule, and an else edge is required.
                </Typography>
                {(selectedNode.rules ?? []).map((rule, index) => (
                  <Stack
                    key={index}
                    direction={{ xs: 'column', sm: 'row' }}
                    spacing={1}
                    alignItems={{ sm: 'center' }}
                  >
                    <TextField
                      size="small"
                      label="Label"
                      value={rule.label}
                      disabled={!canEdit}
                      onChange={(e) =>
                        onSetRules(
                          selectedNode.id,
                          (selectedNode.rules ?? []).map((item, i) =>
                            i === index ? { ...item, label: e.target.value } : item,
                          ),
                        )
                      }
                      sx={{ width: 140, flexShrink: 0 }}
                    />
                    <TextField
                      size="small"
                      label="Expression"
                      placeholder='verdict == "PASS"'
                      value={rule.expression}
                      disabled={!canEdit}
                      onChange={(e) =>
                        onSetRules(
                          selectedNode.id,
                          (selectedNode.rules ?? []).map((item, i) =>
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
                      color="error"
                      disabled={!canEdit}
                      onClick={() =>
                        onSetRules(
                          selectedNode.id,
                          (selectedNode.rules ?? []).filter((_, i) => i !== index),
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
                  disabled={!canEdit}
                  sx={{ alignSelf: 'flex-start' }}
                  onClick={() => {
                    const rules = selectedNode.rules ?? [];
                    let label = 'branch';
                    for (let n = 2; rules.some((rule) => rule.label === label); n++) {
                      label = `branch${n}`;
                    }
                    onSetRules(selectedNode.id, [
                      ...rules,
                      { label, expression: 'verdict == "PASS"' },
                    ]);
                  }}
                >
                  Add rule
                </Button>
              </Stack>
            ) : null}
          </Stack>
        ) : selectedEdge && selection?.type === 'edge' ? (
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.5}
            alignItems={{ sm: 'center' }}
          >
            <Typography variant="subtitle2" sx={{ flex: 1, minWidth: 0 }}>
              {labelFor(
                nodes.find((node) => node.id === selectedEdge.from) ?? {
                  id: selectedEdge.from,
                  kind: 'bot',
                },
              )}{' '}
              →{' '}
              {labelFor(
                nodes.find((node) => node.id === selectedEdge.to) ?? {
                  id: selectedEdge.to,
                  kind: 'bot',
                },
              )}
            </Typography>
            {conditionApplicable(selectedEdge.from, nodes, edges) ? (
              <TextField
                size="small"
                label="Condition"
                placeholder="branch label"
                value={selectedEdge.condition ?? ''}
                disabled={!canEdit}
                onChange={(e) =>
                  onSetEdgeCondition(selection.index, e.target.value)
                }
                sx={{ width: 180 }}
              />
            ) : null}
            <Button
              size="small"
              color="error"
              disabled={!canEdit}
              onClick={() => {
                onRemoveEdge(selection.index);
                onSelectionChange(null);
              }}
            >
              Delete edge
            </Button>
          </Stack>
        ) : (
          <Typography variant="body2" color="text.secondary">
            Drag nodes to arrange them. Drag from a node's right handle to
            another node to draw an edge; drag an existing edge's endpoint
            onto another node to reconnect it. Click a node or edge to edit
            it here. Positions are saved with the flow.
          </Typography>
        )}
      </Box>
    </Stack>
  );
}
