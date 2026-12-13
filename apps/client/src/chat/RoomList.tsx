import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  Box,
  Button,
  FormControlLabel,
  List,
  ListItemButton,
  ListItemText,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import type { Room, RoomVisibility, UserRole } from '../api/types';
import { ink } from '../theme';
import {
  OthersPrivateLabel,
  RoomVisibilityIcon,
  privateRoomKind,
  roomVisibility,
} from './roomVisibility';
import { titleCaseRoomName } from './roomTitle';

type Props = {
  rooms: Room[];
  activeRoomId: string | null;
  onSelect: (roomId: string) => void;
  onCreate: (name: string, visibility: RoomVisibility) => Promise<void>;
  onJoinById?: (roomId: string) => Promise<void>;
  onOpenBots?: () => void;
  onOpenFlows?: () => void;
  flowsActive?: boolean;
  botsActive?: boolean;
  onOpenProfile?: () => void;
  userLabel: string;
  viewerId?: string;
  viewerRole?: UserRole;
};

export function RoomList({
  rooms,
  activeRoomId,
  onSelect,
  onCreate,
  onJoinById,
  onOpenBots,
  onOpenFlows,
  flowsActive = false,
  botsActive = false,
  onOpenProfile,
  userLabel,
  viewerId,
  viewerRole,
}: Props) {
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [name, setName] = useState('');
  const [createPrivate, setCreatePrivate] = useState(false);
  const [joinId, setJoinId] = useState('');
  const [busy, setBusy] = useState(false);

  const { primaryRooms, othersPrivateRooms } = useMemo(() => {
    if (viewerRole !== 'admin') {
      return { primaryRooms: rooms, othersPrivateRooms: [] as Room[] };
    }
    const primary: Room[] = [];
    const others: Room[] = [];
    for (const room of rooms) {
      if (privateRoomKind(room, viewerId) === 'others') others.push(room);
      else primary.push(room);
    }
    return { primaryRooms: primary, othersPrivateRooms: others };
  }, [rooms, viewerId, viewerRole]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await onCreate(name.trim(), createPrivate ? 'private' : 'public');
      setName('');
      setCreatePrivate(false);
      setCreating(false);
    } finally {
      setBusy(false);
    }
  }

  async function submitJoin(e: FormEvent) {
    e.preventDefault();
    if (!onJoinById || !joinId.trim()) return;
    setBusy(true);
    try {
      await onJoinById(joinId.trim());
      setJoinId('');
      setJoining(false);
    } finally {
      setBusy(false);
    }
  }

  function renderRoomButton(room: Room): ReactNode {
    const selected = room.id === activeRoomId;
    return (
      <ListItemButton
        key={room.id}
        selected={selected}
        onClick={() => onSelect(room.id)}
        sx={{
          mb: 0.5,
          borderRadius: 1.5,
          color: ink.sidebarBright,
          gap: 1,
          // Always reserve the accent rail so selected/unselected names share one column.
          borderLeft: '3px solid transparent',
          '&.Mui-selected': {
            bgcolor: ink.sidebarMuted,
            borderLeftColor: ink.accent,
          },
          '&:hover': { bgcolor: 'rgba(45,212,191,0.08)' },
        }}
      >
        <Box
          component="span"
          sx={{
            width: 16,
            minWidth: 16,
            flexShrink: 0,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <RoomVisibilityIcon room={room} viewerId={viewerId} viewerRole={viewerRole} />
        </Box>
        <ListItemText
          primary={titleCaseRoomName(room.name)}
          secondary={
            roomVisibility(room) === 'private' &&
            viewerRole === 'admin' &&
            privateRoomKind(room, viewerId) === 'others'
              ? 'private · other'
              : undefined
          }
          primaryTypographyProps={{
            fontWeight: selected ? 600 : 500,
            noWrap: true,
            textTransform: 'none',
          }}
          secondaryTypographyProps={{
            sx: {
              color: 'rgba(245,158,11,0.8)',
              fontSize: 10,
              letterSpacing: '0.04em',
            },
            noWrap: true,
          }}
        />
      </ListItemButton>
    );
  }

  return (
    <Box
      sx={{
        height: '100%',
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        bgcolor: ink.sidebar,
        color: ink.sidebarText,
      }}
    >
      <Box sx={{ px: 2, pt: 2.5, pb: 1.5 }}>
        <Typography
          variant="h5"
          sx={{ color: ink.sidebarBright, letterSpacing: '-0.03em', fontSize: '1.35rem' }}
        >
          Chatao
        </Typography>
      </Box>

      <Box sx={{ px: 2, pb: 2 }}>
        {onOpenProfile ? (
          <Button
            size="small"
            onClick={onOpenProfile}
            sx={{
              color: ink.sidebarBright,
              px: 0,
              minWidth: 0,
              justifyContent: 'flex-start',
              textTransform: 'none',
              fontWeight: 500,
              '&:hover': { color: ink.accent, bgcolor: 'transparent' },
            }}
          >
            {userLabel}
          </Button>
        ) : (
          <Typography variant="caption" sx={{ color: 'rgba(197,208,219,0.7)' }}>
            {userLabel}
          </Typography>
        )}
      </Box>

      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        sx={{ px: 2, pb: 1 }}
      >
        <Typography
          variant="overline"
          sx={{ letterSpacing: '0.12em', color: ink.accent, lineHeight: 1 }}
        >
          Rooms
        </Typography>
        <Stack direction="row" spacing={0.5}>
          {onJoinById ? (
            <Button
              size="small"
              onClick={() => {
                setJoining((v) => !v);
                setCreating(false);
              }}
              sx={{ color: ink.accent, minWidth: 0, px: 1 }}
            >
              {joining ? 'Cancel' : 'Join'}
            </Button>
          ) : null}
          <Button
            size="small"
            onClick={() => {
              setCreating((v) => !v);
              setJoining(false);
            }}
            sx={{ color: ink.accent, minWidth: 0, px: 1 }}
          >
            {creating ? 'Cancel' : 'New'}
          </Button>
        </Stack>
      </Stack>

      {creating ? (
        <Box component="form" onSubmit={submit} sx={{ px: 2, pb: 1.5 }}>
          <TextField
            size="small"
            fullWidth
            placeholder="Room name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            sx={{
              mb: 1,
              '& .MuiInputBase-root': {
                bgcolor: ink.sidebarMuted,
                color: ink.sidebarBright,
              },
              '& .MuiOutlinedInput-notchedOutline': { borderColor: 'transparent' },
            }}
          />
          <FormControlLabel
            sx={{ mb: 1, ml: 0, color: ink.sidebarText }}
            control={
              <Switch
                size="small"
                checked={createPrivate}
                onChange={(e) => setCreatePrivate(e.target.checked)}
                disabled={busy}
              />
            }
            label={
              <Typography variant="caption" sx={{ color: ink.sidebarText }}>
                {createPrivate ? 'Private' : 'Public'}
              </Typography>
            }
          />
          <Button
            type="submit"
            fullWidth
            variant="contained"
            disabled={busy || !name.trim()}
            size="small"
          >
            Create
          </Button>
        </Box>
      ) : null}

      {joining && onJoinById ? (
        <Box component="form" onSubmit={submitJoin} sx={{ px: 2, pb: 1.5 }}>
          <TextField
            size="small"
            fullWidth
            placeholder="Room id (room_…)"
            value={joinId}
            onChange={(e) => setJoinId(e.target.value)}
            autoFocus
            sx={{
              mb: 1,
              '& .MuiInputBase-root': {
                bgcolor: ink.sidebarMuted,
                color: ink.sidebarBright,
              },
              '& .MuiOutlinedInput-notchedOutline': { borderColor: 'transparent' },
            }}
          />
          <Button
            type="submit"
            fullWidth
            variant="contained"
            disabled={busy || !joinId.trim()}
            size="small"
          >
            Join room
          </Button>
        </Box>
      ) : null}

      <List dense disablePadding sx={{ flex: 1, minHeight: 0, overflow: 'auto', px: 1 }}>
        {rooms.length === 0 ? (
          <Typography variant="body2" sx={{ px: 1.5, py: 2, opacity: 0.7 }}>
            No rooms yet. Create one to start.
          </Typography>
        ) : (
          <>
            {primaryRooms.map(renderRoomButton)}
            {othersPrivateRooms.length > 0 ? (
              <>
                <OthersPrivateLabel />
                {othersPrivateRooms.map(renderRoomButton)}
              </>
            ) : null}
          </>
        )}
      </List>

      {onOpenFlows || onOpenBots ? (
        <Stack
          spacing={0.5}
          sx={{ px: 2, py: 1.5, borderTop: '1px solid rgba(197,208,219,0.12)' }}
        >
          {onOpenFlows ? (
            <Button
              fullWidth
              size="small"
              onClick={onOpenFlows}
              sx={{
                color: flowsActive ? ink.accent : ink.sidebarBright,
                justifyContent: 'flex-start',
                fontWeight: 700,
              }}
            >
              Flows
            </Button>
          ) : null}
          {onOpenBots ? (
            <Button
              fullWidth
              size="small"
              onClick={onOpenBots}
              sx={{
                color: botsActive ? ink.botAmber : ink.sidebarBright,
                justifyContent: 'flex-start',
                fontWeight: 700,
              }}
            >
              Bots
            </Button>
          ) : null}
        </Stack>
      ) : null}
    </Box>
  );
}
