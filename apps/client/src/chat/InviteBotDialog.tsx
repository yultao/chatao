import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Typography,
} from '@mui/material';
import type { ActorRef } from '@chatao/protocol';
import { api } from '../api/http';
import type { BotListItem } from '../api/types';

type Props = {
  open: boolean;
  roomId: string;
  roomName: string;
  members: ActorRef[];
  onClose: () => void;
  onInvited: (members: ActorRef[]) => void;
};

export function InviteBotDialog({
  open,
  roomId,
  roomName,
  members,
  onClose,
  onInvited,
}: Props) {
  const [bots, setBots] = useState<BotListItem[]>([]);
  const [botId, setBotId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const memberIdKey = useMemo(() => members.map((m) => m.id).sort().join(','), [members]);
  const memberIds = useMemo(() => new Set(memberIdKey ? memberIdKey.split(',') : []), [memberIdKey]);
  const candidates = bots.filter((b) => !memberIds.has(b.id));

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const already = new Set(memberIdKey ? memberIdKey.split(',') : []);
    async function load() {
      setError(null);
      setNote(null);
      try {
        // Prefer bots the user owns; fall back to all so others' bots can still be invited.
        const mine = await api.listBots({ mine: true });
        const all = mine.bots.length ? mine : await api.listBots();
        if (cancelled) return;
        setBots(all.bots);
        const first = all.bots.find((b) => !already.has(b.id));
        setBotId(first?.id ?? '');
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load bots');
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, memberIdKey]);

  async function invite() {
    if (!botId) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await api.inviteBotToRoom(roomId, botId);
      onInvited(res.members);
      setNote(
        res.note ??
          'Bot added to the room. A connected bot joins now; otherwise start it with its token.',
      );
      setBotId('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to invite bot');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle sx={{ fontFamily: 'var(--chatao-heading-font)' }}>Invite bot</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Add an existing bot to <strong>{roomName}</strong> as a durable member. A bot that is
          already connected joins now and shows online. On start, the process also auto-joins
          memberships (<code>CHATAO_ROOM_ID</code> optional).
        </Typography>
        {error ? (
          <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setError(null)}>
            {error}
          </Alert>
        ) : null}
        {note ? (
          <Alert severity="success" sx={{ mb: 2 }}>
            {note}
            <Typography
              variant="caption"
              display="block"
              sx={{ mt: 1, fontFamily: 'ui-monospace, monospace' }}
            >
              CHATAO_BOT_TOKEN=… npm start -w @chatao/echo-bot-example
            </Typography>
          </Alert>
        ) : null}
        {candidates.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {bots.length === 0
              ? 'Create a bot first from Bots.'
              : 'Every known bot is already in this room.'}
          </Typography>
        ) : (
          <FormControl fullWidth size="small">
            <InputLabel id="invite-bot-label">Bot</InputLabel>
            <Select
              labelId="invite-bot-label"
              label="Bot"
              value={botId}
              onChange={(e) => setBotId(e.target.value)}
            >
              {candidates.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.displayName ?? b.id}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button
          variant="contained"
          disabled={busy || !botId || candidates.length === 0}
          onClick={() => void invite()}
        >
          Invite
        </Button>
      </DialogActions>
    </Dialog>
  );
}
