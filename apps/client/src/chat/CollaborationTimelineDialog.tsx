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
  type CollabSpan,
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

function barColor(span: CollabSpan): string {
  if (span.kind === 'root') {
    return span.actor.kind === 'bot' ? ink.botAmber : ink.sidebar;
  }
  if (span.kind === 'pending') return 'rgba(15,118,110,0.35)';
  return '#0f766e';
}

function SpanRow({
  span,
  tMin,
  tMax,
}: {
  span: CollabSpan;
  tMin: number;
  tMax: number;
}) {
  const range = Math.max(1, tMax - tMin);
  const left = ((span.startMs - tMin) / range) * 100;
  const width =
    span.kind === 'root'
      ? 0
      : Math.max(0.8, ((span.endMs - span.startMs) / range) * 100);
  const indent = Math.min(span.depth, 6) * 14;
  const duration =
    span.kind === 'root' ? null : formatDuration(span.endMs - span.startMs);

  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', sm: '200px minmax(0, 1fr)' },
        gap: { xs: 0.75, sm: 1.5 },
        alignItems: 'center',
        py: 0.75,
      }}
    >
      <Stack spacing={0.15} sx={{ pl: `${indent}px`, minWidth: 0 }}>
        <Stack direction="row" spacing={0.75} alignItems="baseline">
          <Typography variant="subtitle2" fontWeight={700} noWrap>
            {span.actor.displayName}
          </Typography>
          {span.actor.kind === 'bot' ? (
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
        <Typography variant="caption" color="text.secondary" noWrap title={span.label}>
          {span.kind === 'pending' ? span.label : span.label || '—'}
        </Typography>
      </Stack>

      <Box
        sx={{
          position: 'relative',
          height: 22,
          borderRadius: 1,
          bgcolor: 'rgba(15,23,32,0.04)',
          overflow: 'hidden',
        }}
        title={`${formatClock(span.startMs)}${
          span.kind === 'root' ? '' : ` → ${formatClock(span.endMs)}`
        }`}
      >
        {span.kind === 'root' ? (
          <Box
            sx={{
              position: 'absolute',
              left: `calc(${left}% - 4px)`,
              top: 4,
              width: 8,
              height: 14,
              borderRadius: 0.5,
              bgcolor: barColor(span),
            }}
          />
        ) : (
          <Box
            sx={{
              position: 'absolute',
              left: `${left}%`,
              width: `${width}%`,
              top: 4,
              height: 14,
              borderRadius: 0.75,
              bgcolor: barColor(span),
              opacity: span.kind === 'pending' ? 0.75 : 1,
              backgroundImage:
                span.kind === 'pending'
                  ? 'repeating-linear-gradient(-45deg, transparent, transparent 3px, rgba(255,255,255,0.25) 3px, rgba(255,255,255,0.25) 6px)'
                  : undefined,
            }}
          />
        )}
      </Box>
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

  const hasSpans = timeline.spans.length > 0;

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md" scroll="paper">
      <DialogTitle sx={{ fontFamily: '"Syne", sans-serif', pr: 2 }}>
        <Stack spacing={0.25}>
          <Box component="span">Collaboration timeline</Box>
          <Typography variant="caption" color="text.secondary" fontWeight={500}>
            {roomName} · @-wake waterfall reconstructed from room messages
          </Typography>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {!hasSpans ? (
          <Typography color="text.secondary" sx={{ py: 2 }}>
            No collaboration chain yet. After you @mention bots with structured
            mentions, this view draws wake→reply time spans.
          </Typography>
        ) : (
          <Stack spacing={0.25}>
            <Stack
              direction="row"
              justifyContent="space-between"
              sx={{ px: { sm: '216px' }, mb: 0.5 }}
            >
              <Typography variant="caption" color="text.secondary">
                {formatClock(timeline.tMin)}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {formatClock(timeline.tMax)}
              </Typography>
            </Stack>
            {timeline.spans.map((span) => (
              <SpanRow
                key={span.id}
                span={span}
                tMin={timeline.tMin}
                tMax={timeline.tMax}
              />
            ))}
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ pt: 1.5, display: 'block' }}
            >
              Spans are approximate: start is the parent message send time
              (wake), end is the bot reply send time. No extra tracing protocol.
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
