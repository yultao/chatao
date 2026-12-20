import { Typography } from '@mui/material';
import type { Room, RoomVisibility } from '../api/types';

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
        color: 'var(--chatao-bot-amber)',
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
