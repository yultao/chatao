import { useMemo } from 'react';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material';
import type { RoomMessage } from '@chatao/protocol';
import { ink } from '../theme';
import {
  buildCollaborationTimeline,
  type CollabEdge,
  type CollabRow,
  type CollabSegment,
  type CollabTimeline,
} from './collaborationTimeline';

type Props = {
  open: boolean;
  roomName: string;
  messages: RoomMessage[];
  onClose: () => void;
};

const LABEL_W = 132;
const ROW_H = 36;
const BAR_H = 14;
const AXIS_H = 28;
const PAD_R = 16;
const PAD_L = 8;

function formatClock(ms: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

function formatRelative(ms: number): string {
  const abs = Math.abs(ms);
  const sign = ms < 0 ? '-' : '+';
  if (abs < 1000) return `${sign}${Math.round(abs)}ms`;
  if (abs < 60_000) {
    const s = abs / 1000;
    return `${sign}${s < 10 ? s.toFixed(1) : Math.round(s)}s`;
  }
  const mins = Math.floor(abs / 60_000);
  const secs = Math.round((abs % 60_000) / 1000);
  return `${sign}${mins}m${secs ? ` ${secs}s` : ''}`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

function barFill(seg: CollabSegment, actorKind: CollabRow['actor']['kind']): string {
  if (seg.kind === 'root') {
    return actorKind === 'bot' ? ink.botAmber : ink.sidebar;
  }
  if (seg.kind === 'pending') return 'rgba(15,118,110,0.28)';
  return '#0f766e';
}

function niceTicks(tMin: number, tMax: number, target = 5): number[] {
  const range = Math.max(1, tMax - tMin);
  const raw = range / Math.max(1, target - 1);
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const candidates = [1, 2, 5, 10].map((m) => m * pow);
  const step =
    candidates.find((c) => range / c <= target) ?? candidates[candidates.length - 1]!;
  const ticks: number[] = [];
  const first = Math.ceil(tMin / step) * step;
  for (let t = first; t <= tMax + 1; t += step) {
    ticks.push(t);
    if (ticks.length > 12) break;
  }
  if (!ticks.includes(tMin)) ticks.unshift(tMin);
  if (!ticks.includes(tMax)) ticks.push(tMax);
  return [...new Set(ticks)].sort((a, b) => a - b);
}

function xFor(
  ms: number,
  tMin: number,
  tMax: number,
  trackX: number,
  trackW: number,
): number {
  const range = Math.max(1, tMax - tMin);
  return trackX + ((ms - tMin) / range) * trackW;
}

function WaterfallSvg({ timeline }: { timeline: CollabTimeline }) {
  const { rows, edges, tMin, tMax } = timeline;
  const width = Math.max(560, LABEL_W + 360 + PAD_R);
  const height = AXIS_H + rows.length * ROW_H + 8;
  const trackX = LABEL_W + PAD_L;
  const trackW = width - trackX - PAD_R;
  const ticks = niceTicks(tMin, tMax);

  const rowY = (index: number) => AXIS_H + index * ROW_H + ROW_H / 2;
  const rowIndex = new Map(rows.map((r, i) => [r.actorId, i]));

  const segAnchor = new Map<
    string,
    { row: number; startX: number; endX: number; y: number }
  >();
  rows.forEach((row, i) => {
    const y = rowY(i);
    for (const seg of row.segments) {
      const x0 = xFor(seg.startMs, tMin, tMax, trackX, trackW);
      const x1 =
        seg.kind === 'root'
          ? x0
          : xFor(seg.endMs, tMin, tMax, trackX, trackW);
      segAnchor.set(seg.id, {
        row: i,
        startX: x0,
        endX: Math.max(x1, x0 + (seg.kind === 'root' ? 0 : 2)),
        y,
      });
    }
  });

  return (
    <Box
      component="svg"
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      sx={{
        display: 'block',
        minHeight: height,
        overflow: 'visible',
        fontFamily: '"Figtree", system-ui, sans-serif',
      }}
      role="img"
      aria-label="Collaboration waterfall"
    >
      <defs>
        <marker
          id="collab-arrow"
          markerWidth="7"
          markerHeight="7"
          refX="6"
          refY="3.5"
          orient="auto"
          markerUnits="userSpaceOnUse"
        >
          <path d="M0,0 L7,3.5 L0,7 Z" fill="rgba(15,118,110,0.9)" />
        </marker>
        <pattern
          id="collab-pending"
          width="6"
          height="6"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-45)"
        >
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="6"
            stroke="rgba(255,255,255,0.45)"
            strokeWidth="2"
          />
        </pattern>
      </defs>

      {/* Axis baseline + ticks */}
      <line
        x1={trackX}
        y1={AXIS_H - 6}
        x2={trackX + trackW}
        y2={AXIS_H - 6}
        stroke="rgba(15,23,32,0.12)"
        strokeWidth={1}
      />
      {ticks.map((t) => {
        const x = xFor(t, tMin, tMax, trackX, trackW);
        const rel = formatRelative(t - tMin);
        return (
          <g key={`tick-${t}`}>
            <line
              x1={x}
              y1={AXIS_H - 10}
              x2={x}
              y2={height - 4}
              stroke="rgba(15,23,32,0.06)"
              strokeWidth={1}
            />
            <text
              x={x}
              y={12}
              textAnchor="middle"
              fill="#4a5868"
              fontSize={10}
            >
              {rel}
            </text>
            <text
              x={x}
              y={AXIS_H - 12}
              textAnchor="middle"
              fill="#4a5868"
              fontSize={9}
              opacity={0.85}
            >
              {formatClock(t)}
            </text>
          </g>
        );
      })}

      {/* Rows */}
      {rows.map((row, i) => {
        const y = rowY(i);
        const totalMs = row.segments.reduce(
          (acc, s) => acc + Math.max(0, s.endMs - s.startMs),
          0,
        );
        const showDur =
          !(row.actor.kind === 'user' && row.segments.every((s) => s.kind === 'root'));
        return (
          <g key={row.actorId}>
            <rect
              x={0}
              y={AXIS_H + i * ROW_H}
              width={width}
              height={ROW_H}
              fill={i % 2 === 0 ? 'rgba(15,23,32,0.02)' : 'transparent'}
            />
            <text
              x={4}
              y={y - 2}
              fill="#0c1219"
              fontSize={12}
              fontWeight={700}
            >
              {row.actor.displayName}
            </text>
            {row.actor.kind === 'bot' ? (
              <text
                x={4}
                y={y + 11}
                fill={ink.botAmber}
                fontSize={9}
                fontWeight={700}
                letterSpacing="0.04em"
              >
                BOT
                {showDur ? ` · ${formatDuration(totalMs)}` : ''}
              </text>
            ) : showDur ? (
              <text x={4} y={y + 11} fill="#4a5868" fontSize={9}>
                {formatDuration(totalMs)}
              </text>
            ) : (
              <text x={4} y={y + 11} fill="#4a5868" fontSize={9}>
                start
              </text>
            )}

            {row.segments.map((seg) => (
              <SegmentShape
                key={seg.id}
                seg={seg}
                actorKind={row.actor.kind}
                tMin={tMin}
                tMax={tMax}
                trackX={trackX}
                trackW={trackW}
                y={y}
              />
            ))}
          </g>
        );
      })}

      {/* Handoff arrows: from bar end → bar start */}
      {edges.map((edge) => (
        <EdgePath
          key={edge.id}
          edge={edge}
          anchors={segAnchor}
          rowIndex={rowIndex}
        />
      ))}
    </Box>
  );
}

function SegmentShape({
  seg,
  actorKind,
  tMin,
  tMax,
  trackX,
  trackW,
  y,
}: {
  seg: CollabSegment;
  actorKind: CollabRow['actor']['kind'];
  tMin: number;
  tMax: number;
  trackX: number;
  trackW: number;
  y: number;
}) {
  const x0 = xFor(seg.startMs, tMin, tMax, trackX, trackW);
  const tip = `${formatClock(seg.startMs)}${
    seg.kind === 'root' ? '' : ` → ${formatClock(seg.endMs)}`
  }${seg.label ? `\n${seg.label}` : ''}`;

  if (seg.kind === 'root') {
    return (
      <rect
        x={x0 - 3}
        y={y - BAR_H / 2}
        width={6}
        height={BAR_H}
        rx={1.5}
        fill={barFill(seg, actorKind)}
      >
        <title>{tip}</title>
      </rect>
    );
  }

  const x1 = xFor(seg.endMs, tMin, tMax, trackX, trackW);
  const w = Math.max(3, x1 - x0);
  return (
    <g>
      <rect
        x={x0}
        y={y - BAR_H / 2}
        width={w}
        height={BAR_H}
        rx={3}
        fill={barFill(seg, actorKind)}
        opacity={seg.kind === 'pending' ? 0.95 : 1}
      >
        <title>{tip}</title>
      </rect>
      {seg.kind === 'pending' ? (
        <rect
          x={x0}
          y={y - BAR_H / 2}
          width={w}
          height={BAR_H}
          rx={3}
          fill="url(#collab-pending)"
          pointerEvents="none"
        />
      ) : null}
    </g>
  );
}

function EdgePath({
  edge,
  anchors,
  rowIndex,
}: {
  edge: CollabEdge;
  anchors: Map<string, { row: number; startX: number; endX: number; y: number }>;
  rowIndex: Map<string, number>;
}) {
  const from = anchors.get(edge.fromSegmentId);
  const to = anchors.get(edge.toSegmentId);
  if (!from || !to) return null;

  // Prefer geometry from segment anchors; fall back to row centers.
  const x1 = from.endX;
  const y1 = from.y;
  const x2 = to.startX;
  const y2 = to.y;
  if (
    rowIndex.get(edge.fromActorId) === undefined ||
    rowIndex.get(edge.toActorId) === undefined
  ) {
    return null;
  }

  // Short orthogonal elbow: out from caller end, vertical, into callee start.
  const dx = Math.max(10, Math.min(28, Math.abs(x2 - x1) * 0.35 + 8));
  const midX = x1 + dx;
  const path =
    Math.abs(y2 - y1) < 1
      ? `M ${x1} ${y1} L ${x2} ${y2}`
      : `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`;

  return (
    <path
      d={path}
      fill="none"
      stroke="rgba(15,118,110,0.85)"
      strokeWidth={1.6}
      markerEnd="url(#collab-arrow)"
    >
      <title>{`${edge.fromActorId} → ${edge.toActorId}`}</title>
    </path>
  );
}

export function CollaborationTimelineDialog({
  open,
  roomName,
  messages,
  onClose,
}: Props) {
  const timeline = useMemo(
    () => buildCollaborationTimeline(messages),
    [messages],
  );

  const hasRows = timeline.rows.length > 0;

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md" scroll="paper">
      <DialogTitle sx={{ fontFamily: '"Syne", sans-serif', pr: 2 }}>
        <Stack spacing={0.25}>
          <Box component="span">Collaboration timeline</Box>
          <Typography variant="caption" color="text.secondary" fontWeight={500}>
            {roomName} · one row per actor · @ handoff waterfall
          </Typography>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {!hasRows ? (
          <Typography color="text.secondary" sx={{ py: 2 }}>
            No collaboration chain yet. Structured @mentions wake bots; this
            view draws one row per actor from wake to handoff.
          </Typography>
        ) : (
          <Stack spacing={1}>
            <Box
              sx={{
                overflowX: 'auto',
                borderRadius: 1,
                bgcolor: 'rgba(247,250,252,0.9)',
                border: '1px solid',
                borderColor: 'divider',
                px: 0.5,
                py: 0.5,
              }}
            >
              <WaterfallSvg timeline={timeline} />
            </Box>
            <Typography variant="caption" color="text.secondary">
              Axis: relative from first event (+ms/s) with clock times. Bars run
              wake → @handoff or finish. Arrows are caller → callee.
            </Typography>
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
