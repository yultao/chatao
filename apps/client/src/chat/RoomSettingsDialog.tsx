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
import type { Room, RoomVisibility } from '../api/types';
import {
  ROOM_AUTO_ACT_CONTINUITY,
  ROOM_AUTO_ACT_POLICY_OPTIONS,
  roomPolicyHint,
} from './autoActCopy';
import { roomVisibility } from './roomVisibility';

type Props = {
  open: boolean;
  room: Room;
  canEdit: boolean;
  /** Owner or admin — clear history only. */
  canClear: boolean;
  onClose: () => void;
  onSave: (input: {
    name?: string;
    visibility?: RoomVisibility;
    autoActPolicy?: RoomAutoActPolicy;
    autoActContinuity?: boolean;
  }) => Promise<void>;
  onClearHistory: () => Promise<void>;
  onDelete: () => Promise<void>;
};

export function RoomSettingsDialog({
  open,
  room,
  canEdit,
  canClear,
  onClose,
  onSave,
  onClearHistory,
  onDelete,
}: Props) {
  const [name, setName] = useState(room.name);
  const [visibility, setVisibility] = useState<RoomVisibility>(roomVisibility(room));
  const [policy, setPolicy] = useState<RoomAutoActPolicy>(
    room.autoActPolicy ?? 'default',
  );
  const [continuity, setContinuity] = useState(room.autoActContinuity !== false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(room.name);
    setVisibility(roomVisibility(room));
    setPolicy(room.autoActPolicy ?? 'default');
    setContinuity(room.autoActContinuity !== false);
    setError(null);
    setConfirmClear(false);
    setConfirmDelete(false);
  }, [open, room]);

  const policyHint = roomPolicyHint(policy);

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
        visibility?: RoomVisibility;
        autoActPolicy?: RoomAutoActPolicy;
        autoActContinuity?: boolean;
      } = {};
      if (trimmed !== room.name) patch.name = trimmed;
      if (visibility !== roomVisibility(room)) patch.visibility = visibility;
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

  async function handleClearHistory() {
    if (!canClear) return;
    setBusy(true);
    setError(null);
    try {
      await onClearHistory();
      setConfirmClear(false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear history');
      setConfirmClear(false);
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

          <FormControl fullWidth size="small" disabled={!canEdit || busy}>
            <InputLabel id="room-visibility-label">Visibility</InputLabel>
            <Select
              labelId="room-visibility-label"
              label="Visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as RoomVisibility)}
            >
              <MenuItem value="public">Public — anyone can join</MenuItem>
              <MenuItem value="private">Private — owner / members / admin</MenuItem>
            </Select>
            <FormHelperText>
              {visibility === 'private'
                ? 'Hidden from other users’ room lists (admins still see it).'
                : 'Listed for every signed-in user.'}
            </FormHelperText>
          </FormControl>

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
                renderValue={(value) =>
                  ROOM_AUTO_ACT_POLICY_OPTIONS.find((o) => o.value === value)?.label ?? value
                }
              >
                {ROOM_AUTO_ACT_POLICY_OPTIONS.map((opt) => (
                  <MenuItem key={opt.value} value={opt.value} sx={{ alignItems: 'flex-start' }}>
                    <Box sx={{ py: 0.25, whiteSpace: 'normal' }}>
                      <Typography variant="body2">{opt.label}</Typography>
                      <Typography variant="caption" color="text.secondary" display="block">
                        {opt.hint}
                      </Typography>
                    </Box>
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
              label={ROOM_AUTO_ACT_CONTINUITY.label}
            />
            <Typography variant="caption" color="text.secondary" display="block" sx={{ ml: 0.5 }}>
              {ROOM_AUTO_ACT_CONTINUITY.hint} Bot auto-act strategy is set on the bot (env /
              register) — not edited here.
            </Typography>
          </Box>

          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ fontFamily: 'ui-monospace, monospace' }}
          >
            id: {room.id}
          </Typography>

          {!canEdit ? (
            <Alert severity="info">
              {canClear
                ? 'Only the room creator can edit name and auto-act. You can clear history.'
                : 'Only the room creator can change these settings.'}
            </Alert>
          ) : null}

          {canClear || canEdit ? (
            <Box
              sx={{
                pt: 1,
                borderTop: '1px solid',
                borderColor: 'divider',
              }}
            >
              <Stack spacing={2}>
                {canClear ? (
                  !confirmClear ? (
                    <Button
                      color="warning"
                      disabled={busy || confirmDelete}
                      onClick={() => {
                        setConfirmDelete(false);
                        setConfirmClear(true);
                      }}
                    >
                      Clear history / 清空记录…
                    </Button>
                  ) : (
                    <Stack spacing={1}>
                      <Alert severity="warning">
                        Clear all messages in “{room.name}”? This cannot be undone.
                      </Alert>
                      <Stack direction="row" spacing={1}>
                        <Button
                          color="warning"
                          variant="contained"
                          disabled={busy}
                          onClick={() => void handleClearHistory()}
                        >
                          Clear permanently
                        </Button>
                        <Button disabled={busy} onClick={() => setConfirmClear(false)}>
                          Cancel
                        </Button>
                      </Stack>
                    </Stack>
                  )
                ) : null}

                {canEdit ? (
                  !confirmDelete ? (
                    <Button
                      color="error"
                      disabled={busy || confirmClear}
                      onClick={() => {
                        setConfirmClear(false);
                        setConfirmDelete(true);
                      }}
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
                  )
                ) : null}
              </Stack>
            </Box>
          ) : null}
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
