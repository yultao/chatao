import { useState, type FormEvent } from 'react';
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
  onSelect: (roomId: string) => void;
  onCreate: (name: string) => Promise<void>;
  userLabel: string;
  onLogout: () => void;
};

export function RoomList({
  rooms,
  activeRoomId,
  onSelect,
  onCreate,
  userLabel,
  onLogout,
}: Props) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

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

  return (
    <Box
      sx={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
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
        <Button
          size="small"
          onClick={() => setCreating((v) => !v)}
          sx={{ color: ink.accent, minWidth: 0, px: 1 }}
        >
          {creating ? 'Cancel' : 'New'}
        </Button>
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

      <List dense disablePadding sx={{ flex: 1, overflow: 'auto', px: 1 }}>
        {rooms.length === 0 ? (
          <Typography variant="body2" sx={{ px: 1.5, py: 2, opacity: 0.7 }}>
            No rooms yet. Create one to start.
          </Typography>
        ) : (
          rooms.map((room) => {
            const selected = room.id === activeRoomId;
            return (
              <ListItemButton
                key={room.id}
                selected={selected}
                onClick={() => onSelect(room.id)}
                sx={{
                  borderRadius: 1.5,
                  mb: 0.5,
                  color: ink.sidebarBright,
                  '&.Mui-selected': {
                    bgcolor: ink.sidebarMuted,
                    borderLeft: `3px solid ${ink.accent}`,
                  },
                  '&:hover': { bgcolor: 'rgba(45,212,191,0.08)' },
                }}
              >
                <ListItemText
                  primary={room.name}
                  primaryTypographyProps={{ fontWeight: selected ? 600 : 500, noWrap: true }}
                />
              </ListItemButton>
            );
          })
        )}
      </List>
    </Box>
  );
}
