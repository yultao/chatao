import { Box, Tooltip, Typography } from '@mui/material';
import type { Room, RoomVisibility, UserRole } from '../api/types';
import { ink } from '../theme';

export function roomVisibility(room: Room): RoomVisibility {
  return room.visibility === 'private' ? 'private' : 'public';
}

/** Classify private rooms for admin sidebar cues. */
export type PrivateRoomKind = 'own' | 'others';

export function privateRoomKind(
  room: Room,
  viewerId: string | undefined,
): PrivateRoomKind | null {
  if (roomVisibility(room) !== 'private') return null;
  if (viewerId && room.created_by === viewerId) return 'own';
  return 'others';
}

type IconProps = {
  room: Room;
  viewerId?: string;
  viewerRole?: UserRole;
};

/**
 * Compact sidebar icon — public vs private; admin sees a distinct cue for
 * other people's private rooms (not their own).
 */
export function RoomVisibilityIcon({ room, viewerId, viewerRole }: IconProps) {
  const visibility = roomVisibility(room);
  if (visibility === 'public') {
    return (
      <Tooltip title="Public" placement="right">
        <Box
          component="span"
          aria-label="Public"
          sx={{
            width: 16,
            height: 16,
            flexShrink: 0,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'rgba(197,208,219,0.75)',
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.75" />
            <path
              d="M3 12h18M12 3c2.5 2.8 3.8 5.8 3.8 9S14.5 18.2 12 21c-2.5-2.8-3.8-5.8-3.8-9S9.5 5.8 12 3z"
              stroke="currentColor"
              strokeWidth="1.5"
            />
          </svg>
        </Box>
      </Tooltip>
    );
  }

  const kind = privateRoomKind(room, viewerId);
  const othersPrivate = viewerRole === 'admin' && kind === 'others';

  if (othersPrivate) {
    return (
      <Tooltip title="Private (someone else)" placement="right">
        <Box
          component="span"
          aria-label="Private — someone else"
          sx={{
            width: 16,
            height: 16,
            flexShrink: 0,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#f59e0b',
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
            <rect
              x="5"
              y="10"
              width="14"
              height="10"
              rx="2"
              stroke="currentColor"
              strokeWidth="1.75"
            />
            <path
              d="M8 10V7a4 4 0 0 1 8 0v3"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            />
            <circle cx="12" cy="15" r="1.25" fill="currentColor" />
          </svg>
        </Box>
      </Tooltip>
    );
  }

  return (
    <Tooltip title="Private" placement="right">
      <Box
        component="span"
        aria-label="Private"
        sx={{
          width: 16,
          height: 16,
          flexShrink: 0,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: ink.accent,
        }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
          <rect
            x="5"
            y="10"
            width="14"
            height="10"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.75"
          />
          <path
            d="M8 10V7a4 4 0 0 1 8 0v3"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      </Box>
    </Tooltip>
  );
}

/** Optional section label above admin "others' private" rooms. */
export function OthersPrivateLabel() {
  return (
    <Typography
      variant="caption"
      sx={{
        display: 'block',
        px: 1.5,
        pt: 1.25,
        pb: 0.5,
        color: 'rgba(245,158,11,0.85)',
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
        fontSize: 10,
        fontWeight: 600,
      }}
    >
      Others’ private
    </Typography>
  );
}
