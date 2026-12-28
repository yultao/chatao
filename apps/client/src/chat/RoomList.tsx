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
import type { Flow, Room, RoomVisibility, UserRole } from '../api/types';
import { ink } from '../theme';
import { PrivateRoomIcon, RoomStrategyIcon } from './sidebarIcons';
import {
  OthersPrivateLabel,
  privateRoomKind,
  roomVisibility,
} from './roomVisibility';
import { sortRooms } from './roomOrder';
import { titleCaseRoomName } from './roomTitle';
import {
  SidebarHeaderButton,
  SidebarSection,
  sidebarFieldSx,
  sidebarItemSx,
} from './SidebarSection';

type Props = {
  rooms: Room[];
  flows: Flow[];
  activeRoomId: string | null;
  onSelect: (roomId: string) => void;
  onCreate: (name: string, visibility: RoomVisibility) => Promise<void>;
  onJoinById?: (roomId: string) => Promise<void>;
  expanded: boolean;
  onExpand: () => void;
  viewerId?: string;
  viewerRole?: UserRole;
};

export function RoomList({
  rooms,
  flows,
  activeRoomId,
  onSelect,
  onCreate,
  onJoinById,
  expanded,
  onExpand,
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
    const ordered = sortRooms(rooms);
    if (viewerRole !== 'admin') {
      return { primaryRooms: ordered, othersPrivateRooms: [] as Room[] };
    }
    const primary: Room[] = [];
    const others: Room[] = [];
    for (const room of ordered) {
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
        sx={{ ...sidebarItemSx, gap: 1 }}
      >
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, flexShrink: 0 }}>
          <RoomStrategyIcon
            flowId={room.flowId}
            autoActPolicy={room.autoActPolicy}
            graph={flows.find((flow) => flow.id === room.flowId)?.graph}
          />
          {roomVisibility(room) === 'private' ? <PrivateRoomIcon /> : null}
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
              color: 'var(--chatao-bot-amber)',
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
    <SidebarSection
      label="Rooms"
      expanded={expanded}
      onExpand={onExpand}
      headerActions={
        <Stack direction="row" spacing={0.5}>
          {onJoinById ? (
            <SidebarHeaderButton
              onClick={() => {
                setJoining((v) => !v);
                setCreating(false);
              }}
            >
              {joining ? 'Cancel' : 'Join'}
            </SidebarHeaderButton>
          ) : null}
          <SidebarHeaderButton
            onClick={() => {
              setCreating((v) => !v);
              setJoining(false);
            }}
          >
            {creating ? 'Cancel' : 'New'}
          </SidebarHeaderButton>
        </Stack>
      }
    >
      {creating ? (
        <Box component="form" onSubmit={submit} sx={{ px: 2, pb: 1.5, flexShrink: 0 }}>
          <TextField
            size="small"
            fullWidth
            placeholder="Room name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            sx={sidebarFieldSx}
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
            Create room
          </Button>
        </Box>
      ) : null}

      {joining && onJoinById ? (
        <Box component="form" onSubmit={submitJoin} sx={{ px: 2, pb: 1.5, flexShrink: 0 }}>
          <TextField
            size="small"
            fullWidth
            placeholder="Room id (room_…)"
            value={joinId}
            onChange={(e) => setJoinId(e.target.value)}
            autoFocus
            sx={sidebarFieldSx}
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

    </SidebarSection>
  );
}
