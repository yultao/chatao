import { useEffect, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormHelperText,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import type { RoomAutoActPolicy } from '@chatao/protocol';
import type { Room } from '../api/types';

const POLICY_OPTIONS: Array<{
  value: RoomAutoActPolicy;
  label: string;
  hint: string;
}> = [
  {
    value: 'default',
    label: 'Bots decide (default)',
    hint: 'Each bot’s own autoAct wins (`default` ≡ `bots_decide`).',
  },
  {
    value: 'bots_decide',
    label: 'Bots decide',
    hint: 'Same as default — respect each bot’s profile autoAct.',
  },
  {
    value: 'mention_only',
    label: 'Mention only',
    hint: 'Force mention-gated (+ continuity if enabled); ignore bot always.',
  },
  {
    value: 'open',
    label: 'Open',
    hint: 'Treat bots as always unless that bot is never.',
  },
];

type Props = {
  open: boolean;
  room: Room;
  canEdit: boolean;
  onClose: () => void;
  onSave: (input: {
    name?: string;
    autoActPolicy?: RoomAutoActPolicy;
    autoActContinuity?: boolean;
  }) => Promise<void>;
  onDelete: () => Promise<void>;
};

export function RoomSettingsDialog({
  open,
  room,
  canEdit,
  onClose,
  onSave,
  onDelete,
}: Props) {
  const [name, setName] = useState(room.name);
  const [policy, setPolicy] = useState<RoomAutoActPolicy>(
    room.autoActPolicy ?? 'default',
  );
  const [continuity, setContinuity] = useState(room.autoActContinuity !== false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(room.name);
    setPolicy(room.autoActPolicy ?? 'default');
    setContinuity(room.autoActContinuity !== false);
    setError(null);
    setConfirmDelete(false);
  }, [open, room]);

  const policyHint =
    POLICY_OPTIONS.find((o) => o.value === policy)?.hint ?? '';

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!canEdit) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Room name is required');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const patch: {
        name?: string;
        autoActPolicy?: RoomAutoActPolicy;
        autoActContinuity?: boolean;
      } = {};
      if (trimmed !== room.name) patch.name = trimmed;
      if (policy !== (room.autoActPolicy ?? 'default')) patch.autoActPolicy = policy;
      if (continuity !== (room.autoActContinuity !== false)) {
        patch.autoActContinuity = continuity;
      }
      if (Object.keys(patch).length === 0) {
        onClose();
        return;
      }
      await onSave(patch);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save room');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!canEdit) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete room');
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Room settings</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5} component="form" id="room-settings-form" onSubmit={handleSave}>
          {error ? <Alert severity="error">{error}</Alert> : null}

          <TextField
            label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            fullWidth
            disabled={!canEdit || busy}
            autoFocus={canEdit}
          />

          <Box>
            <Typography variant="overline" color="text.secondary" sx={{ letterSpacing: '0.08em' }}>
              Auto-act (room)
            </Typography>
            <FormControl fullWidth size="small" sx={{ mt: 1 }} disabled={!canEdit || busy}>
              <InputLabel id="room-auto-act-policy-label">Policy</InputLabel>
              <Select
                labelId="room-auto-act-policy-label"
                label="Policy"
                value={policy}
                onChange={(e) => setPolicy(e.target.value as RoomAutoActPolicy)}
              >
                {POLICY_OPTIONS.map((opt) => (
                  <MenuItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </MenuItem>
                ))}
              </Select>
              <FormHelperText>{policyHint}</FormHelperText>
            </FormControl>

            <FormControlLabel
              sx={{ mt: 1.5, ml: 0 }}
              control={
                <Switch
                  checked={continuity}
                  onChange={(e) => setContinuity(e.target.checked)}
                  disabled={!canEdit || busy}
                />
              }
              label="Continuity (follow-ups without re-@)"
            />
            <Typography variant="caption" color="text.secondary" display="block" sx={{ ml: 0.5 }}>
              When on, mention-mode bots keep listening after a reply (reply-to / active
              interlocutor). Bot-level autoAct stays on the bot (env / register) — not edited
              here.
            </Typography>
          </Box>

          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ fontFamily: 'ui-monospace, monospace' }}
          >
            id: {room.id}
          </Typography>

          {canEdit ? (
            <Box
              sx={{
                pt: 1,
                borderTop: '1px solid',
                borderColor: 'divider',
              }}
            >
              {!confirmDelete ? (
                <Button
                  color="error"
                  disabled={busy}
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete room…
                </Button>
              ) : (
                <Stack spacing={1}>
                  <Alert severity="warning">
                    Delete “{room.name}”? Messages and memberships will be removed.
                  </Alert>
                  <Stack direction="row" spacing={1}>
                    <Button
                      color="error"
                      variant="contained"
                      disabled={busy}
                      onClick={() => void handleDelete()}
                    >
                      Delete permanently
                    </Button>
                    <Button disabled={busy} onClick={() => setConfirmDelete(false)}>
                      Cancel
                    </Button>
                  </Stack>
                </Stack>
              )}
            </Box>
          ) : (
            <Alert severity="info">Only the room creator can change these settings.</Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          Close
        </Button>
        {canEdit ? (
          <Button
            type="submit"
            form="room-settings-form"
            variant="contained"
            disabled={busy || !name.trim()}
          >
            Save
          </Button>
        ) : null}
      </DialogActions>
    </Dialog>
  );
}
