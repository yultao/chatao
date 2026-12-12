import { useMemo, useRef, useState, useLayoutEffect } from 'react';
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
} from './collaborationTimeline';

type Props = {
  open: boolean;
  roomName: string;
  messages: RoomMessage[];
  onClose: () => void;
};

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

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

function barColor(seg: CollabSegment, actorKind: CollabRow['actor']['kind']): string {
  if (seg.kind === 'root') {
    return actorKind === 'bot' ? ink.botAmber : ink.sidebar;
  }
  if (seg.kind === 'pending') return 'rgba(15,118,110,0.35)';
  return '#0f766e';
}

type Anchor = { x: number; y: number };

function SegmentBar({
  segment,
  actorKind,
  tMin,
  tMax,
  barRef,
}: {
  segment: CollabSegment;
  actorKind: CollabRow['actor']['kind'];
  tMin: number;
  tMax: number;
  barRef?: (el: HTMLElement | null) => void;
}) {
  const range = Math.max(1, tMax - tMin);
  const left = ((segment.startMs - tMin) / range) * 100;
  const width =
    segment.kind === 'root'
      ? 0
      : Math.max(0.8, ((segment.endMs - segment.startMs) / range) * 100);

  return (
    <Box
      ref={barRef}
      data-seg={segment.id}
      sx={{
        position: 'absolute',
        left:
          segment.kind === 'root' ? `calc(${left}% - 4px)` : `${left}%`,
        width: segment.kind === 'root' ? 8 : `${width}%`,
        top: 4,
        height: 14,
        borderRadius: segment.kind === 'root' ? 0.5 : 0.75,
        bgcolor: barColor(segment, actorKind),
        opacity: segment.kind === 'pending' ? 0.75 : 1,
        backgroundImage:
          segment.kind === 'pending'
            ? 'repeating-linear-gradient(-45deg, transparent, transparent 3px, rgba(255,255,255,0.25) 3px, rgba(255,255,255,0.25) 6px)'
            : undefined,
        zIndex: 1,
      }}
      title={`${formatClock(segment.startMs)}${
        segment.kind === 'root' ? '' : ` → ${formatClock(segment.endMs)}`
      }`}
    />
  );
}

function ActorRow({
  row,
  tMin,
  tMax,
  registerSeg,
}: {
  row: CollabRow;
  tMin: number;
  tMax: number;
  registerSeg: (segId: string, el: HTMLElement | null) => void;
}) {
  const totalMs = row.segments.reduce(
    (acc, s) => acc + Math.max(0, s.endMs - s.startMs),
    0,
  );
  const duration =
    row.actor.kind === 'user' && row.segments.every((s) => s.kind === 'root')
      ? null
      : formatDuration(totalMs);
  const label =
    row.segments.find((s) => s.kind === 'pending')?.label ??
    [...row.segments].reverse().find((s) => s.label)?.label ??
    '—';

  return (
    <Box
      data-actor-row={row.actorId}
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', sm: '168px minmax(0, 1fr)' },
        gap: { xs: 0.75, sm: 1.5 },
        alignItems: 'center',
        py: 0.75,
        position: 'relative',
      }}
    >
      <Stack spacing={0.15} sx={{ minWidth: 0 }}>
        <Stack direction="row" spacing={0.75} alignItems="baseline">
          <Typography variant="subtitle2" fontWeight={700} noWrap>
            {row.actor.displayName}
          </Typography>
          {row.actor.kind === 'bot' ? (
            <Typography
              variant="caption"
              sx={{
                color: ink.botAmber,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                fontSize: 10,
              }}
            >
              bot
            </Typography>
          ) : null}
          {duration ? (
            <Typography variant="caption" color="text.secondary" noWrap>
              {duration}
            </Typography>
          ) : null}
        </Stack>
        <Typography
          variant="caption"
          color="text.secondary"
          noWrap
          title={label}
        >
          {label || '—'}
        </Typography>
      </Stack>

      <Box
        sx={{
          position: 'relative',
          height: 22,
          borderRadius: 1,
          bgcolor: 'rgba(15,23,32,0.04)',
        }}
      >
        {row.segments.map((segment) => (
          <SegmentBar
            key={segment.id}
            segment={segment}
            actorKind={row.actor.kind}
            tMin={tMin}
            tMax={tMax}
            barRef={(el) => registerSeg(segment.id, el)}
          />
        ))}
      </Box>
    </Box>
  );
}

function EdgeOverlay({
  edges,
  anchors,
  containerSize,
}: {
  edges: CollabEdge[];
  anchors: Map<string, { start: Anchor; end: Anchor }>;
  containerSize: { w: number; h: number };
}) {
  if (!edges.length || containerSize.w <= 0) return null;

  return (
    <Box
      component="svg"
      width={containerSize.w}
      height={containerSize.h}
      sx={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        overflow: 'visible',
        zIndex: 2,
      }}
    >
      <defs>
        <marker
          id="collab-edge-arrow"
          markerWidth="8"
          markerHeight="8"
          refX="6"
          refY="3"
          orient="auto"
          markerUnits="strokeWidth"
        >
          <path d="M0,0 L6,3 L0,6 Z" fill="rgba(15,118,110,0.85)" />
        </marker>
      </defs>
      {edges.map((edge) => {
        const from = anchors.get(edge.fromSegmentId)?.end;
        const to = anchors.get(edge.toSegmentId)?.start;
        if (!from || !to) return null;
        // Orthogonal-ish curve: drop/rise then across — readable waterfall link.
        const midY = (from.y + to.y) / 2;
        const path = `M ${from.x} ${from.y} C ${from.x + 12} ${from.y}, ${from.x + 12} ${midY}, ${from.x + 18} ${midY} L ${to.x - 18} ${midY} C ${to.x - 12} ${midY}, ${to.x - 12} ${to.y}, ${to.x} ${to.y}`;
        return (
          <path
            key={edge.id}
            d={path}
            fill="none"
            stroke="rgba(15,118,110,0.75)"
            strokeWidth={1.75}
            markerEnd="url(#collab-edge-arrow)"
          />
        );
      })}
    </Box>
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
  const trackRef = useRef<HTMLDivElement | null>(null);
  const segEls = useRef(new Map<string, HTMLElement>());
  const [anchors, setAnchors] = useState(
    new Map<string, { start: Anchor; end: Anchor }>(),
  );
  const [containerSize, setContainerSize] = useState({ w: 0, h: 0 });

  const registerSeg = (segId: string, el: HTMLElement | null) => {
    if (el) segEls.current.set(segId, el);
    else segEls.current.delete(segId);
  };

  useLayoutEffect(() => {
    if (!open || !hasRows) return;

    const measure = () => {
      const root = trackRef.current;
      if (!root) return;
      const rootRect = root.getBoundingClientRect();
      const next = new Map<string, { start: Anchor; end: Anchor }>();
      for (const [id, el] of segEls.current) {
        const r = el.getBoundingClientRect();
        next.set(id, {
          start: {
            x: r.left - rootRect.left,
            y: r.top - rootRect.top + r.height / 2,
          },
          end: {
            x: r.right - rootRect.left,
            y: r.top - rootRect.top + r.height / 2,
          },
        });
      }
      setAnchors(next);
      setContainerSize({ w: root.clientWidth, h: root.clientHeight });
    };

    measure();
    const ro = new ResizeObserver(measure);
    if (trackRef.current) ro.observe(trackRef.current);
    return () => ro.disconnect();
  }, [open, hasRows, timeline]);

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md" scroll="paper">
      <DialogTitle sx={{ fontFamily: '"Syne", sans-serif', pr: 2 }}>
        <Stack spacing={0.25}>
          <Box component="span">Collaboration timeline</Box>
          <Typography variant="caption" color="text.secondary" fontWeight={500}>
            {roomName} · one row per bot · @ handoff waterfall
          </Typography>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {!hasRows ? (
          <Typography color="text.secondary" sx={{ py: 2 }}>
            No collaboration chain yet. After you @mention bots with structured
            mentions, this view draws one row per bot with wake→handoff spans.
          </Typography>
        ) : (
          <Stack spacing={0.25}>
            <Stack
              direction="row"
              justifyContent="space-between"
              sx={{ px: { sm: '184px' }, mb: 0.5 }}
            >
              <Typography variant="caption" color="text.secondary">
                {formatClock(timeline.tMin)}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {formatClock(timeline.tMax)}
              </Typography>
            </Stack>
            <Box ref={trackRef} sx={{ position: 'relative' }}>
              <EdgeOverlay
                edges={timeline.edges}
                anchors={anchors}
                containerSize={containerSize}
              />
              <Stack spacing={0.25}>
                {timeline.rows.map((row) => (
                  <ActorRow
                    key={row.actorId}
                    row={row}
                    tMin={timeline.tMin}
                    tMax={timeline.tMax}
                    registerSeg={registerSeg}
                  />
                ))}
              </Stack>
            </Box>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ pt: 1.5, display: 'block' }}
            >
              Each bot is one row. A bar runs from wake until that bot @-hands
              off (or finishes). Arrows are caller → callee at the handoff.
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
