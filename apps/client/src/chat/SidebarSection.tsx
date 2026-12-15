import type { ReactNode } from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import { ink } from '../theme';

/**
 * One accordion section of the left sidebar (ROOMS / FLOWS / BOTS).
 * Exactly one section is expanded at a time; headers are always visible.
 * The expanded section's list owns the only scrollbar in the sidebar:
 * header and create form stay fixed above it.
 */
export function SidebarSection({
  label,
  expanded,
  onExpand,
  headerActions,
  standalone = false,
  children,
}: {
  label: string;
  expanded: boolean;
  onExpand: () => void;
  /** Narrow single-section mode: no accordion siblings, so no chevron. */
  standalone?: boolean;
  /** New / Join buttons; rendered only while expanded. */
  headerActions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        flex: expanded ? 1 : '0 0 auto',
        borderTop: '1px solid rgba(197,208,219,0.12)',
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        onClick={expanded ? undefined : onExpand}
        sx={{
          px: 2,
          py: 1,
          flexShrink: 0,
          cursor: expanded ? 'default' : 'pointer',
          '&:hover': expanded
            ? undefined
            : { bgcolor: 'rgba(45,212,191,0.06)' },
        }}
      >
        <Typography
          variant="overline"
          sx={{
            letterSpacing: '0.12em',
            lineHeight: 1,
            color: expanded ? ink.accent : ink.sidebarText,
            fontWeight: expanded ? 700 : 500,
          }}
        >
          {standalone ? '' : expanded ? '▾ ' : '▸ '}
          {label}
        </Typography>
        {expanded ? headerActions : null}
      </Stack>
      {expanded ? children : null}
    </Box>
  );
}

/** Text button in a section header (New / Join / Cancel). */
export function SidebarHeaderButton({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <Button
      size="small"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      sx={{ color: ink.accent, minWidth: 0, px: 1 }}
    >
      {children}
    </Button>
  );
}

/** Dark text-field styling shared by the sidebar create forms. */
export const sidebarFieldSx = {
  mb: 1,
  '& .MuiInputBase-root': {
    bgcolor: ink.sidebarMuted,
    color: ink.sidebarBright,
  },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'transparent' },
  '& .MuiInputLabel-root': { color: ink.sidebarText },
} as const;

/** Selected-item styling shared by the three sidebar lists. */
export const sidebarItemSx = {
  mb: 0.5,
  borderRadius: 1.5,
  color: ink.sidebarBright,
  // Always reserve the accent rail so selected/unselected names share one column.
  borderLeft: '3px solid transparent',
  '&.Mui-selected': {
    bgcolor: ink.sidebarMuted,
    borderLeftColor: ink.accent,
  },
  '&:hover': { bgcolor: 'rgba(45,212,191,0.08)' },
} as const;

export const sidebarSecondarySx = {
  color: 'rgba(197,208,219,0.65)',
  fontSize: 11,
} as const;
