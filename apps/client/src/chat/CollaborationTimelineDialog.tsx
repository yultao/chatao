import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItemButton,
  ListItemText,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { RoomMessage } from '@chatao/protocol';
import { ink } from '../theme';
import { api } from '../api/http';
import {
  edgeAnchorMs,
  handoffArrow,
  listCollaborationWindows,
  suggestedExportFilename,
  timelineExportMarkdown,
  timelineForWindow,
  type CollabEdge,
  type CollabRow,
  type CollabSegment,
  type CollabTimeline,
  type CollabWindow,
} from './collaborationTimeline';

type Props = {
  open: boolean;
  roomName: string;
  messages: RoomMessage[];
  onClose: () => void;
};

const LABEL_W = 132;
/** Floor for a row group: room for the two-line label. */
const ROW_H = 36;
/** One lane per turn within a bot's row group; queued turns stack below. */
const LANE_H = 8;
const BAR_H = 5;
/** Two label rows (relative, then clock) plus the baseline. */
const AXIS_H = 44;
const PAD_R = 16;
const PAD_L = 8;
/** Violet connector: hue far from teal-green running, orange waiting,
 * and gray pending, so a 1px line never reads as a bar color. Steel blue
 * sat too close to the teal bars and read as green. Plain maps it to
 * near-black / near-white gray instead. */
const ARROW_STROKE = 'var(--chatao-arrow)';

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
    return actorKind === 'bot' ? ink.botAmber : 'var(--mui-palette-text-primary)';
  }
  if (seg.kind === 'pending') return 'var(--chatao-pending)';
  return 'var(--mui-palette-primary-main)';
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

function spacedTicks(
  ticks: number[],
  tMin: number,
  tMax: number,
  trackX: number,
  trackW: number,
  minGap = 76,
): number[] {
  if (ticks.length <= 1) return ticks;
  const x = (t: number) => xFor(t, tMin, tMax, trackX, trackW);
  const last = ticks[ticks.length - 1]!;
  if (x(last) - x(ticks[0]!) < minGap) return [ticks[0]!];
  const kept: number[] = [ticks[0]!];
  for (const t of ticks.slice(1, -1)) {
    if (x(t) - x(kept[kept.length - 1]!) >= minGap) kept.push(t);
  }
  while (kept.length > 1 && x(last) - x(kept[kept.length - 1]!) < minGap) {
    kept.pop();
  }
  if (kept[kept.length - 1] !== last) kept.push(last);
  return kept;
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
  const rowH = (row: CollabRow) =>
    Math.max(ROW_H, row.segments.length * LANE_H + 8);
  const rowTops: number[] = [];
  {
    let top = AXIS_H;
    for (const row of rows) {
      rowTops.push(top);
      top += rowH(row);
    }
  }
  const height = (rowTops[rowTops.length - 1] ?? AXIS_H) +
    (rows.length ? rowH(rows[rows.length - 1]!) : 0) + 8;
  const trackX = LABEL_W + PAD_L;
  const trackW = width - trackX - PAD_R;
  const ticks = spacedTicks(
    niceTicks(tMin, tMax),
    tMin,
    tMax,
    trackX,
    trackW,
  );

  const rowY = (index: number) => rowTops[index]! + rowH(rows[index]!) / 2;
  /** Center y of one segment's lane inside its row group. */
  const laneY = (index: number, lane: number) => {
    const row = rows[index]!;
    if (row.segments.length <= 1) return rowY(index);
    // Center the lane stack in the row group (ROW_H floor can exceed it).
    const stackTop =
      rowTops[index]! + (rowH(row) - row.segments.length * LANE_H) / 2;
    return stackTop + lane * LANE_H + LANE_H / 2;
  };
  const rowIndex = new Map(rows.map((r, i) => [r.actorId, i]));

  const segAnchor = new Map<
    string,
    {
      row: number;
      startX: number;
      endX: number;
      y: number;
      wakeMs: number;
      startMs: number;
      endMs: number;
    }
  >();
  rows.forEach((row, i) => {
    row.segments.forEach((seg, lane) => {
      const x0 = xFor(seg.startMs, tMin, tMax, trackX, trackW);
      const x1 = xFor(seg.endMs, tMin, tMax, trackX, trackW);
      const xWake = xFor(seg.wakeMs, tMin, tMax, trackX, trackW);
      // Root markers are a 6px tick centered on the message time.
      // startX is the waiting portion's left edge (the @ time) so arrows
      // land where the queued turn began waiting.
      const startX = seg.kind === 'root' ? x0 - 3 : Math.min(xWake, x0);
      const endX = seg.kind === 'root' ? x0 + 3 : Math.max(x1, x0 + 2);
      segAnchor.set(seg.id, {
        row: i,
        startX,
        endX,
        y: laneY(i, lane),
        wakeMs: seg.wakeMs,
        startMs: seg.startMs,
        endMs: seg.endMs,
      });
    });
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
        style={{ stroke: 'var(--mui-palette-divider)' }}
        strokeWidth={1}
      />
      {ticks.map((t) => {
        const x = xFor(t, tMin, tMax, trackX, trackW);
        const rel = formatRelative(t - tMin);
        return (
          <g key={`tick-${t}`}>
            <line
              x1={x}
              y1={AXIS_H - 6}
              x2={x}
              y2={height - 4}
              style={{ stroke: 'var(--chatao-code-bg)' }}
              strokeWidth={1}
            />
            <text
              x={x}
              y={12}
              textAnchor="middle"
              style={{ fill: 'var(--mui-palette-text-secondary)' }}
              fontSize={10}
            >
              {rel}
            </text>
            <text
              x={x}
              y={28}
              textAnchor="middle"
              style={{ fill: 'var(--mui-palette-text-secondary)' }}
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
              y={rowTops[i]}
              width={width}
              height={rowH(row)}
              style={{ fill: i % 2 === 0 ? 'var(--chatao-row-alt)' : 'transparent' }}
            />
            <text
              x={4}
              y={y - 2}
              style={{ fill: 'var(--mui-palette-text-primary)' }}
              fontSize={12}
              fontWeight={700}
            >
              {row.actor.displayName}
            </text>
            {row.actor.kind === 'bot' ? (
              <text
                x={4}
                y={y + 11}
                style={{ fill: ink.botAmber }}
                fontSize={9}
                fontWeight={700}
                letterSpacing="0.04em"
              >
                BOT
                {showDur ? ` · ${formatDuration(totalMs)}` : ''}
              </text>
            ) : showDur ? (
              <text x={4} y={y + 11} style={{ fill: 'var(--mui-palette-text-secondary)' }} fontSize={9}>
                {formatDuration(totalMs)}
              </text>
            ) : (
              <text x={4} y={y + 11} style={{ fill: 'var(--mui-palette-text-secondary)' }} fontSize={9}>
                start
              </text>
            )}
          </g>
        );
      })}

      {/* Connector lines sit under the span bars so a connector never
          covers a bar. Arrowheads are a separate layer on top: lanes are
          only 3px apart, so a head drawn under the bars is hidden behind
          the lane above/below its target. */}
      {edges.map((edge) => (
        <EdgePath
          key={edge.id}
          edge={edge}
          anchors={segAnchor}
          rowIndex={rowIndex}
          xAtMs={(ms) => xFor(ms, tMin, tMax, trackX, trackW)}
          layer="line"
        />
      ))}

      {rows.map((row, i) => (
        <g key={`${row.actorId}-spans`}>
          {row.segments.map((seg, lane) => (
            <SegmentShape
              key={seg.id}
              seg={seg}
              actorKind={row.actor.kind}
              tMin={tMin}
              tMax={tMax}
              trackX={trackX}
              trackW={trackW}
              y={laneY(i, lane)}
            />
          ))}
        </g>
      ))}

      {edges.map((edge) => (
        <EdgePath
          key={`${edge.id}-head`}
          edge={edge}
          anchors={segAnchor}
          rowIndex={rowIndex}
          xAtMs={(ms) => xFor(ms, tMin, tMax, trackX, trackW)}
          layer="head"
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
  const queued = seg.wakeMs < seg.startMs;
  const tip = `${
    queued ? `waiting ${formatClock(seg.wakeMs)} → ` : ''
  }${formatClock(seg.startMs)}${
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
        style={{ fill: barFill(seg, actorKind) }}
      >
        <title>{tip}</title>
      </rect>
    );
  }

  const x1 = xFor(seg.endMs, tMin, tMax, trackX, trackW);
  const w = Math.max(3, x1 - x0);
  const xWake = xFor(seg.wakeMs, tMin, tMax, trackX, trackW);
  return (
    <g>
      {queued ? (
        <>
          {/* Waiting in the turn queue: orange + hatched. Orange, not pale
              green: pale-green hatched was too easily confused with the
              gray-hatched pending (still running, not posted) bar. Solid
              fill, not opacity: translucent fill blended with the
              alternating row shading, so waiting bars differed by row.
              Plain theme maps --chatao-waiting to a mid gray instead. */}
          <rect
            x={xWake}
            y={y - BAR_H / 2}
            width={Math.max(2, x0 - xWake)}
            height={BAR_H}
            rx={1.5}
            style={{
              fill: 'var(--chatao-waiting)',
            }}
          >
            <title>{tip}</title>
          </rect>
          <rect
            x={xWake}
            y={y - BAR_H / 2}
            width={Math.max(2, x0 - xWake)}
            height={BAR_H}
            rx={1.5}
            fill="url(#collab-pending)"
            pointerEvents="none"
          />
        </>
      ) : null}
      <rect
        x={x0}
        y={y - BAR_H / 2}
        width={w}
        height={BAR_H}
        rx={1.5}
        style={{ fill: barFill(seg, actorKind) }}
      >
        <title>{tip}</title>
      </rect>
      {seg.kind === 'pending' ? (
        <rect
          x={x0}
          y={y - BAR_H / 2}
          width={w}
          height={BAR_H}
          rx={1.5}
          fill="url(#collab-pending)"
          pointerEvents="none"
        />
      ) : null}
    </g>
  );
}

const ARROW_HEAD_LEN = 4.5;
const ARROW_HEAD_HALF = 1.8;

function EdgePath({
  edge,
  anchors,
  rowIndex,
  xAtMs,
  layer,
}: {
  edge: CollabEdge;
  layer: 'line' | 'head';
  anchors: Map<
    string,
    {
      row: number;
      startX: number;
      endX: number;
      y: number;
      wakeMs: number;
      startMs: number;
      endMs: number;
    }
  >;
  rowIndex: Map<string, number>;
  xAtMs: (ms: number) => number;
}) {
  const from = anchors.get(edge.fromSegmentId);
  const to = anchors.get(edge.toSegmentId);
  if (!from || !to) return null;

  // Anchor at the mention time on both bars (clamped), not caller-end →
  // callee-running-start: a queued callee's waiting portion begins at the
  // @, on its own lane, so the arrow lands there and never runs backward.
  const { fromMs, toMs } = edgeAnchorMs(edge, from, to);
  const x1 = Math.min(Math.max(xAtMs(fromMs), from.startX), from.endX);
  const y1 = from.y;
  const x2 = Math.max(
    Math.min(Math.max(xAtMs(toMs), to.startX), to.endX),
    x1,
  );
  const y2 = to.y;
  if (
    rowIndex.get(edge.fromActorId) === undefined ||
    rowIndex.get(edge.toActorId) === undefined
  ) {
    return null;
  }

  const arrow = handoffArrow({
    fromEndX: x1,
    fromY: y1,
    toStartX: x2,
    toY: y2,
    barH: BAR_H,
  });

  if (layer === 'head') {
    const { tipX, tipY, dirX, dirY } = arrow;
    const baseX = tipX - dirX * ARROW_HEAD_LEN;
    const baseY = tipY - dirY * ARROW_HEAD_LEN;
    const points = [
      `${tipX},${tipY}`,
      `${baseX - dirY * ARROW_HEAD_HALF},${baseY + dirX * ARROW_HEAD_HALF}`,
      `${baseX + dirY * ARROW_HEAD_HALF},${baseY - dirX * ARROW_HEAD_HALF}`,
    ].join(' ');
    return (
      <polygon points={points} style={{ fill: ARROW_STROKE }} pointerEvents="none" />
    );
  }

  return (
    <path
      d={arrow.path}
      fill="none"
      style={{ stroke: ARROW_STROKE }}
      strokeWidth={1.25}
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <title>{`${edge.fromActorId} → ${edge.toActorId}`}</title>
    </path>
  );
}

function windowSpanLabel(window: CollabWindow): string {
  const span = window.endMs - window.startMs;
  if (span <= 0) return formatClock(window.startMs);
  return `${formatClock(window.startMs)} – ${formatClock(window.endMs)} · ${formatDuration(span)}`;
}

export function CollaborationTimelineDialog({
  open,
  roomName,
  messages,
  onClose,
}: Props) {
  const windows = useMemo(() => listCollaborationWindows(messages), [messages]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const active =
    windows.find((w) => w.id === selectedId) ??
    windows[windows.length - 1] ??
    null;
  const timeline = useMemo(
    () => (active ? timelineForWindow(active) : null),
    [active],
  );
  const selectedRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || !active) return;
    selectedRef.current?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const hasRows = (timeline?.rows.length ?? 0) > 0;

  // Export: one segment -> Markdown file; folder picked here = topic.
  const [exportOpen, setExportOpen] = useState(false);
  const [exportRoot, setExportRoot] = useState('');
  const [folders, setFolders] = useState<string[]>([]);
  const [folder, setFolder] = useState('');
  const [filename, setFilename] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportResult, setExportResult] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const openExport = () => {
    if (!active) return;
    setFilename(suggestedExportFilename(roomName, active));
    setExportResult(null);
    setExportError(null);
    setExportOpen(true);
    void api
      .listExportFolders()
      .then((r) => {
        setExportRoot(r.root);
        setFolders(r.folders);
      })
      .catch(() => undefined);
  };

  const doExport = () => {
    if (!active || exportBusy) return;
    setExportBusy(true);
    setExportError(null);
    void api
      .exportTimeline({
        folder: folder.trim(),
        filename: filename.trim(),
        content: timelineExportMarkdown(roomName, active),
      })
      .then((r) => setExportResult(r.path))
      .catch((err: unknown) =>
        setExportError(err instanceof Error ? err.message : 'Export failed'),
      )
      .finally(() => setExportBusy(false));
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="lg" scroll="paper">
      <DialogTitle sx={{ fontFamily: 'var(--chatao-heading-font)', pr: 2 }}>
        <Stack spacing={0.25}>
          <Box component="span">Collaboration timeline</Box>
          <Typography variant="caption" color="text.secondary" fontWeight={500}>
            {roomName} · one segment at a time · wake waterfall
          </Typography>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {windows.length === 0 ? (
          <Typography color="text.secondary" sx={{ py: 2 }}>
            No collaboration chain yet. Each human message opens a segment;
            bots that answer it — by @mention or always-policy — appear here.
          </Typography>
        ) : (
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.5}
            alignItems="stretch"
          >
            <Box
              sx={{
                width: { xs: '100%', sm: 248 },
                flexShrink: 0,
                maxHeight: { xs: 180, sm: 440 },
                overflow: 'auto',
                borderRight: { sm: '1px solid' },
                borderColor: 'divider',
                pr: { sm: 1 },
              }}
            >
              <Typography
                variant="caption"
                color="text.secondary"
                fontWeight={700}
                sx={{ px: 1, pb: 0.5, display: 'block' }}
              >
                Segments
              </Typography>
              <List dense disablePadding aria-label="Timeline segments">
                {windows.map((w, i) => {
                  const selected = w.id === active?.id;
                  return (
                    <ListItemButton
                      key={w.id}
                      selected={selected}
                      onClick={() => setSelectedId(w.id)}
                      ref={selected ? selectedRef : undefined}
                      aria-current={selected ? 'true' : undefined}
                      sx={{
                        alignItems: 'flex-start',
                        py: 0.75,
                        mb: 0.25,
                        borderRadius: 1,
                        borderLeft: '3px solid transparent',
                        '&.Mui-selected': {
                          bgcolor: 'var(--chatao-stream-bg)',
                          borderLeftColor: 'primary.main',
                        },
                      }}
                    >
                      <ListItemText
                        primary={`${i + 1}. ${w.senderName}`}
                        secondary={
                          <>
                            {w.label || 'Message'}
                            <Box component="span" sx={{ display: 'block' }}>
                              {windowSpanLabel(w)}
                            </Box>
                          </>
                        }
                        primaryTypographyProps={{
                          variant: 'body2',
                          fontWeight: selected ? 700 : 600,
                          noWrap: true,
                        }}
                        secondaryTypographyProps={{
                          component: 'span',
                          variant: 'caption',
                          color: 'text.secondary',
                          sx: { display: 'block' },
                        }}
                      />
                    </ListItemButton>
                  );
                })}
              </List>
            </Box>
            <Stack spacing={1} sx={{ flex: 1, minWidth: 0 }}>
              {active ? (
                <Typography variant="caption" color="text.secondary">
                  {active.senderName}
                  {active.label ? ` · ${active.label}` : ''} · {windowSpanLabel(active)}
                </Typography>
              ) : null}
              {!hasRows || !timeline ? (
                <Typography color="text.secondary" sx={{ py: 2 }}>
                  No bot replies in this segment yet. Bots that answer here,
                  by @mention or always-policy, draw one row per actor from
                  wake to finish.
                </Typography>
              ) : (
                <Box
                  sx={{
                    overflowX: 'auto',
                    borderRadius: 1,
                    bgcolor: ink.panelBg,
                    border: '1px solid',
                    borderColor: 'divider',
                    px: 0.5,
                    py: 0.5,
                  }}
                >
                  <WaterfallSvg timeline={timeline} />
                </Box>
              )}
              <Typography variant="caption" color="text.secondary">
                This axis runs from the human message through the last message
                before the next one. One bar per turn, stacked in lanes under
                each bot: solid green is running (wake to @handoff or
                finish); an orange hatched stretch before it is time queued
                waiting while the bot finished its previous turn; a gray
                hatched bar is a turn still running that has not posted yet.
                Always-policy bots start at the human message even without
                an @. Arrows land at the @
                time, so they never run backward.
              </Typography>
            </Stack>
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={openExport} disabled={!active}>
          Export segment
        </Button>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>

      <Dialog open={exportOpen} onClose={() => setExportOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Export this segment</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {active
                ? `${active.messages.length} messages · graph + original text, no summary.`
                : ''}
              {exportRoot ? ` Saved under ${exportRoot}` : ''}
            </Typography>
            <TextField
              label="Folder (topic)"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              helperText={
                folders.length
                  ? `Existing: ${folders.join(' · ')} — type one, or a new name to create it. Empty = export root.`
                  : 'Type a folder name to create it. Empty = export root.'
              }
              fullWidth
            />
            <TextField
              label="Filename"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              fullWidth
            />
            {exportResult ? (
              <Typography variant="body2" color="success.main">
                Exported to {exportResult}
              </Typography>
            ) : null}
            {exportError ? (
              <Typography variant="body2" color="error">
                {exportError}
              </Typography>
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setExportOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            onClick={doExport}
            disabled={exportBusy || !filename.trim()}
          >
            Export
          </Button>
        </DialogActions>
      </Dialog>
    </Dialog>
  );
}
