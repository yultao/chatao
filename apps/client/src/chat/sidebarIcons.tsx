import { Box, Tooltip } from '@mui/material';
import { ink } from '../theme';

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
        sx={{ ...slotSx, color: always
            ? ink.accent
            : tone === 'paper'
              ? 'text.secondary'
              : 'rgba(197,208,219,0.75)' }}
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

function FlowKindGlyph({ kind }: { kind: FlowKind }) {
  const common = {
    width: 14,
    height: 14,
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

/** Flow icon by type; tooltip carries type + size. */
export function FlowGraphIcon({ graph }: { graph: GraphLike }) {
  const kind = flowKind(graph);
  const title = `${FLOW_KIND_LABEL[kind]} · ${graph.nodes.length} nodes · ${graph.edges.length} edges`;
  return (
    <Tooltip title={title} placement="right">
      <Box
        component="span"
        aria-label={title}
        sx={{
          ...slotSx,
          color: kind === 'decision' ? ink.accent : 'rgba(197,208,219,0.75)',
        }}
      >
        <FlowKindGlyph kind={kind} />
      </Box>
    </Tooltip>
  );
}
