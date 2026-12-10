import { useState, type FormEvent, type MouseEvent } from 'react';
import {
  Box,
  Button,
  IconButton,
  List,
  ListItemButton,
  ListItemText,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { Room } from '../api/types';
import { ink } from '../theme';

type Props = {
  rooms: Room[];
  activeRoomId: string | null;
  currentUserId?: string | null;
  onSelect: (roomId: string) => void;
  onCreate: (name: string) => Promise<void>;
  onRename?: (roomId: string, name: string) => Promise<void>;
  onDelete?: (roomId: string) => Promise<void>;
  onJoinById?: (roomId: string) => Promise<void>;
  onOpenBots?: () => void;
  userLabel: string;
  onLogout: () => void;
};

export function RoomList({
  rooms,
  activeRoomId,
  currentUserId,
  onSelect,
  onCreate,
  onRename,
  onDelete,
  onJoinById,
  onOpenBots,
  userLabel,
  onLogout,
}: Props) {
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [name, setName] = useState('');
  const [joinId, setJoinId] = useState('');
  const [busy, setBusy] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await onCreate(name.trim());
      setName('');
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

  function startRename(e: MouseEvent, room: Room) {
    e.stopPropagation();
    setRenamingId(room.id);
    setRenameValue(room.name);
  }

  async function submitRename(e: FormEvent) {
    e.preventDefault();
    if (!onRename || !renamingId || !renameValue.trim()) return;
    setBusy(true);
    try {
      await onRename(renamingId, renameValue.trim());
      setRenamingId(null);
      setRenameValue('');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(e: MouseEvent, room: Room) {
    e.stopPropagation();
    if (!onDelete) return;
    const ok = window.confirm(
      `Delete room “${room.name}”? Messages and memberships will be removed.`,
    );
    if (!ok) return;
    setBusy(true);
    try {
      await onDelete(room.id);
      if (renamingId === room.id) {
        setRenamingId(null);
        setRenameValue('');
      }
    } finally {
      setBusy(false);
    }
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
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        sx={{ px: 2, pt: 2.5, pb: 1.5 }}
      >
        <Typography
          variant="h5"
          sx={{ color: ink.sidebarBright, letterSpacing: '-0.03em', fontSize: '1.35rem' }}
        >
          Chatao
        </Typography>
        <IconButton
          size="small"
          onClick={onLogout}
          title="Sign out"
          sx={{ color: ink.sidebarText, fontSize: 13, borderRadius: 1, px: 1 }}
        >
          Out
        </IconButton>
      </Stack>

      <Typography variant="caption" sx={{ px: 2, pb: 2, color: 'rgba(197,208,219,0.7)' }}>
        {userLabel}
      </Typography>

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
          rooms.map((room) => {
            const selected = room.id === activeRoomId;
            const isOwner = Boolean(currentUserId && room.created_by === currentUserId);
            const isRenaming = renamingId === room.id;
            return (
              <Box key={room.id} sx={{ mb: 0.5 }}>
                {isRenaming && onRename ? (
                  <Box
                    component="form"
                    onSubmit={submitRename}
                    sx={{
                      px: 1,
                      py: 0.75,
                      borderRadius: 1.5,
                      bgcolor: ink.sidebarMuted,
                      borderLeft: `3px solid ${ink.accent}`,
                    }}
                  >
                    <TextField
                      size="small"
                      fullWidth
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      autoFocus
                      sx={{
                        mb: 0.75,
                        '& .MuiInputBase-root': {
                          bgcolor: 'rgba(15,23,32,0.35)',
                          color: ink.sidebarBright,
                        },
                        '& .MuiOutlinedInput-notchedOutline': { borderColor: 'transparent' },
                      }}
                    />
                    <Stack direction="row" spacing={0.5}>
                      <Button
                        type="submit"
                        size="small"
                        variant="contained"
                        disabled={busy || !renameValue.trim()}
                        sx={{ flex: 1 }}
                      >
                        Save
                      </Button>
                      <Button
                        size="small"
                        disabled={busy}
                        onClick={() => {
                          setRenamingId(null);
                          setRenameValue('');
                        }}
                        sx={{ color: ink.sidebarText }}
                      >
                        Cancel
                      </Button>
                    </Stack>
                  </Box>
                ) : (
                  <ListItemButton
                    selected={selected}
                    onClick={() => onSelect(room.id)}
                    sx={{
                      borderRadius: 1.5,
                      color: ink.sidebarBright,
                      '&.Mui-selected': {
                        bgcolor: ink.sidebarMuted,
                        borderLeft: `3px solid ${ink.accent}`,
                      },
                      '&:hover': { bgcolor: 'rgba(45,212,191,0.08)' },
                      pr: isOwner && (onRename || onDelete) ? 0.5 : undefined,
                    }}
                  >
                    <ListItemText
                      primary={room.name}
                      primaryTypographyProps={{ fontWeight: selected ? 600 : 500, noWrap: true }}
                    />
                    {isOwner && (onRename || onDelete) ? (
                      <Stack direction="row" spacing={0} onClick={(e) => e.stopPropagation()}>
                        {onRename ? (
                          <IconButton
                            size="small"
                            title="Rename room"
                            disabled={busy}
                            onClick={(e) => startRename(e, room)}
                            sx={{ color: ink.sidebarText, fontSize: 12, px: 0.75 }}
                          >
                            Ren
                          </IconButton>
                        ) : null}
                        {onDelete ? (
                          <IconButton
                            size="small"
                            title="Delete room"
                            disabled={busy}
                            onClick={(e) => void handleDelete(e, room)}
                            sx={{ color: '#fca5a5', fontSize: 12, px: 0.75 }}
                          >
                            Del
                          </IconButton>
                        ) : null}
                      </Stack>
                    ) : null}
                  </ListItemButton>
                )}
              </Box>
            );
          })
        )}
      </List>

      {onOpenBots ? (
        <Box sx={{ px: 2, py: 1.5, borderTop: '1px solid rgba(197,208,219,0.12)' }}>
          <Button
            fullWidth
            size="small"
            onClick={onOpenBots}
            sx={{
              color: ink.botAmber,
              justifyContent: 'flex-start',
              fontWeight: 700,
            }}
          >
            My bots
          </Button>
        </Box>
      ) : null}
    </Box>
  );
}
