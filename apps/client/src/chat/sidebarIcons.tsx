import { Box, Tooltip } from '@mui/material';
import type { RoomAutoActPolicy } from '@chatao/protocol';
import { roomIconStrategy, type SmartChoice } from './roomCollaboration';
import { usePlainAppearance } from '../appearance';
import { ink } from '../theme';

/**
 * One gray for room strategy glyphs, bot marks, and flow glyphs.
 * Strokes use currentColor. Sidebar is the dark rail; paper is the light pane.
 */
export const iconTone = {
  sidebar: 'var(--chatao-sidebar-faint)',
  paper: 'text.secondary',
} as const;

/** Bot avatar fill: mid slate, lighter in light mode, darker in dark mode. */
export const botAvatarSx = {
  bgcolor: ink.avatarBg,
  color: '#fff',
} as const;

const slotSx = {
  width: 16,
  height: 16,
  minWidth: 16,
  flexShrink: 0,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
} as const;

/** Bot reply policy: solid dot = always replies; @ = mention only. */
export function BotPolicyIcon({
  autoAct,
  tone = 'sidebar',
}: {
  autoAct?: string;
  tone?: 'sidebar' | 'paper';
}) {
  const always = autoAct === 'always';
  return (
    <Tooltip title={always ? 'Always replies' : 'Mention only'} placement="right">
      <Box
        component="span"
        aria-label={always ? 'Always replies' : 'Mention only'}
        sx={{
          ...slotSx,
          color: tone === 'paper' ? iconTone.paper : iconTone.sidebar,
        }}
      >
        {always ? (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
            <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.75" />
            <circle cx="12" cy="12" r="3.5" fill="currentColor" />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
            <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.75" />
            <path
              d="M16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.6 7.2"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            />
          </svg>
        )}
      </Box>
    </Tooltip>
  );
}

export type FlowKind = 'decision' | 'join' | 'fork' | 'chain' | 'graph';

type GraphLike = {
  nodes: Array<{ id: string; kind: string; systemOp?: string; join?: string }>;
  edges: Array<{ from: string; to: string; condition?: string }>;
};

/** Classify a flow by shape: decision > join > fork > chain > graph. */
export function flowKind(graph: GraphLike): FlowKind {
  const { nodes, edges } = graph;
  if (
    nodes.some((n) => n.kind === 'system' && n.systemOp === 'decision') ||
    edges.some((e) => e.condition)
  ) {
    return 'decision';
  }
  if (
    nodes.some(
      (n) => n.join === 'all' || (n.kind === 'system' && n.systemOp === 'join'),
    )
  ) {
    return 'join';
  }
  const outDegree = new Map<string, number>();
  const inDegree = new Map<string, number>();
  for (const e of edges) {
    outDegree.set(e.from, (outDegree.get(e.from) ?? 0) + 1);
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }
  if ([...outDegree.values()].some((d) => d > 1)) return 'fork';
  const botNodes = nodes.filter((n) => n.kind === 'bot').length;
  if (
    botNodes > 0 &&
    [...outDegree.values()].every((d) => d <= 1) &&
    [...inDegree.values()].every((d) => d <= 1)
  ) {
    return 'chain';
  }
  return 'graph';
}

const FLOW_KIND_LABEL: Record<FlowKind, string> = {
  decision: 'Decision flow',
  join: 'Fork-join flow',
  fork: 'Fork flow',
  chain: 'Chain flow',
  graph: 'Flow',
};

function FlowKindGlyph({ kind, size = 14 }: { kind: FlowKind; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    'aria-hidden': true,
  } as const;
  switch (kind) {
    case 'chain':
      return (
        <svg {...common}>
          <path d="M7.5 12h3M13.5 12h3" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="5" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.75" />
          <circle cx="12" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.75" />
          <circle cx="19" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.75" />
        </svg>
      );
    case 'join':
      return (
        <svg {...common}>
          <path
            d="M5 12h4M9 12l5-6M9 12l5 6M14 6h3M14 18h3"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <circle cx="5" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.75" />
          <rect
            x="16.5"
            y="9.5"
            width="5"
            height="5"
            stroke="currentColor"
            strokeWidth="1.75"
          />
        </svg>
      );
    case 'fork':
      return (
        <svg {...common}>
          <path d="M7 12h4M11 12l5-6M11 12l5 6" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="5" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.75" />
          <circle cx="19" cy="6" r="2.5" stroke="currentColor" strokeWidth="1.75" />
          <circle cx="19" cy="18" r="2.5" stroke="currentColor" strokeWidth="1.75" />
        </svg>
      );
    case 'decision':
      return (
        <svg {...common}>
          <path
            d="M12 3l6 9-6 9-6-9z"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <path d="M9 12h6" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <path
            d="M6 5v6a3 3 0 0 0 3 3h6M6 11h9"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <circle cx="6" cy="5" r="2.5" stroke="currentColor" strokeWidth="1.75" />
          <circle cx="18" cy="11" r="2.5" stroke="currentColor" strokeWidth="1.75" />
          <circle cx="18" cy="19" r="2.5" stroke="currentColor" strokeWidth="1.75" />
        </svg>
      );
  }
}

const SMART_STRATEGY_LABEL: Record<SmartChoice, string> = {
  always: 'Always',
  mentions: 'Mentions',
  bots: 'Bots',
};

/** Smart-mode mark. Same stroke weight as the flow glyphs, and not a graph. */
function SmartStrategyGlyph({ choice, size = 14 }: { choice: SmartChoice; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    'aria-hidden': true,
  } as const;
  if (choice === 'always') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.75" />
        <circle cx="12" cy="12" r="3.5" fill="currentColor" />
      </svg>
    );
  }
  if (choice === 'mentions') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.75" />
        <path
          d="M16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.6 7.2"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="7" cy="8" r="2.25" stroke="currentColor" strokeWidth="1.75" />
      <circle cx="17" cy="8" r="2.25" stroke="currentColor" strokeWidth="1.75" />
      <circle cx="12" cy="16.5" r="2.25" stroke="currentColor" strokeWidth="1.75" />
    </svg>
  );
}

/** Flows / Bots switches on the collapsed room rail. */
export function SidebarNavIcon({ kind }: { kind: 'flows' | 'bots' }) {
  return (
    <Box component="span" aria-hidden sx={{ ...slotSx, color: iconTone.sidebar }}>
      {kind === 'flows' ? <FlowKindGlyph kind="graph" /> : <SmartStrategyGlyph choice="bots" />}
    </Box>
  );
}

/**
 * Fullscreen corners for the chat-pane control.
 * Outward corners hide both rails; inward corners show the rails again.
 */
export function SidebarFocusIcon({ hidden }: { hidden: boolean }) {
  const stroke = {
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      {hidden ? (
        <>
          <path d="M9 4.75V9H4.75" {...stroke} />
          <path d="M15 4.75V9h4.25" {...stroke} />
          <path d="M9 19.25V15H4.75" {...stroke} />
          <path d="M15 19.25V15h4.25" {...stroke} />
        </>
      ) : (
        <>
          <path d="M9 4.75H4.75V9" {...stroke} />
          <path d="M15 4.75h4.25V9" {...stroke} />
          <path d="M9 19.25H4.75V15" {...stroke} />
          <path d="M15 19.25h4.25V15" {...stroke} />
        </>
      )}
    </svg>
  );
}

/** Expand or collapse a sidebar rail. Points toward the motion. */
export function SidebarChevron({ direction }: { direction: 'left' | 'right' }) {
  const d = direction === 'left' ? 'M14.5 6.5 9 12l5.5 5.5' : 'M9.5 6.5 15 12l-5.5 5.5';
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d={d}
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Invite control on the collapsed member rail. */
export function InviteGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="9" cy="8" r="3" stroke="currentColor" strokeWidth="1.75" />
      <path
        d="M3.5 18.5c.6-2.6 2.8-4 5.5-4s4.9 1.4 5.5 4"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path d="M18 8v6M15 11h6" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

/** Flow icon by type; tooltip carries type + size. */
export function FlowGraphIcon({
  graph,
  tooltip = true,
}: {
  graph: GraphLike;
  tooltip?: boolean;
}) {
  const kind = flowKind(graph);
  const title = `${FLOW_KIND_LABEL[kind]} · ${graph.nodes.length} nodes · ${graph.edges.length} edges`;
  const mark = (
    <Box
      component="span"
      aria-label={tooltip ? title : undefined}
      aria-hidden={tooltip ? undefined : true}
      sx={{
        ...slotSx,
        color: iconTone.sidebar,
      }}
    >
      <FlowKindGlyph kind={kind} />
    </Box>
  );
  if (!tooltip) return mark;
  return (
    <Tooltip title={title} placement="right">
      {mark}
    </Tooltip>
  );
}

function LockGlyph({ size = 9 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="5" y="11" width="14" height="9" rx="1.5" stroke="currentColor" strokeWidth="2.25" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" />
    </svg>
  );
}

function roomInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

/**
 * Room icon at bot-avatar size (36): initials disc, flow/strategy type
 * as a small badge bottom-right, lock overlay top-right when private.
 * Plain: no disc fill, initials + badges in gray.
 */
export function RoomAvatar({
  name,
  flowId,
  autoActPolicy,
  graph,
  isPrivate = false,
  tooltip = true,
}: {
  name: string;
  flowId?: string | null;
  autoActPolicy?: RoomAutoActPolicy;
  graph?: GraphLike | null;
  isPrivate?: boolean;
  tooltip?: boolean;
}) {
  const plain = usePlainAppearance();
  const strategy = roomIconStrategy({ flowId, autoActPolicy });
  const kindLabel =
    strategy.kind === 'flow'
      ? graph
        ? FLOW_KIND_LABEL[flowKind(graph)]
        : 'Flow'
      : SMART_STRATEGY_LABEL[strategy.choice];
  const title = isPrivate ? `${kindLabel} · Private` : kindLabel;
  const badge = (
    <Box
      aria-hidden
      sx={{
        position: 'absolute',
        right: -2,
        bottom: -2,
        width: 16,
        height: 16,
        borderRadius: '50%',
        display: 'grid',
        placeItems: 'center',
        color: plain ? iconTone.sidebar : ink.sidebarBright,
        bgcolor: plain ? 'transparent' : ink.sidebarMuted,
        border: plain ? 'none' : '1.5px solid var(--chatao-sidebar)',
      }}
    >
      {strategy.kind === 'flow' ? (
        <FlowKindGlyph kind={graph ? flowKind(graph) : 'graph'} size={11} />
      ) : (
        <SmartStrategyGlyph choice={strategy.choice} size={11} />
      )}
    </Box>
  );
  const avatar = (
    <Box
      component="span"
      aria-label={tooltip ? title : undefined}
      aria-hidden={tooltip ? undefined : true}
      sx={{ position: 'relative', width: 36, height: 36, flexShrink: 0, display: 'inline-block' }}
    >
      <Box
        sx={{
          width: 36,
          height: 36,
          borderRadius: '50%',
          display: 'grid',
          placeItems: 'center',
          fontSize: 13,
          fontWeight: 600,
          ...(plain
            ? { color: iconTone.sidebar }
            : { bgcolor: ink.avatarBg, color: '#fff' }),
        }}
      >
        {roomInitials(name)}
      </Box>
      {badge}
      {isPrivate ? (
        <Box
          aria-hidden
          sx={{
            position: 'absolute',
            right: -2,
            top: -2,
            width: 14,
            height: 14,
            borderRadius: '50%',
            display: 'grid',
            placeItems: 'center',
            color: plain ? iconTone.sidebar : ink.sidebarBright,
            bgcolor: plain ? 'transparent' : ink.sidebarMuted,
          }}
        >
          <LockGlyph />
        </Box>
      ) : null}
    </Box>
  );
  if (!tooltip) return avatar;
  return (
    <Tooltip title={title} placement="right">
      {avatar}
    </Tooltip>
  );
}
