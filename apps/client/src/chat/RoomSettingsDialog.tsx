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
  FormHelperText,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { roomAutoActPolicyForFlow, type RoomAutoActPolicy } from '@chatao/protocol';
import type { Room, RoomVisibility } from '../api/types';
import {
  ROOM_AUTO_ACT_POLICY_OPTIONS,
  ROOM_FLOW_POLICY_HINT,
  roomPolicyHint,
} from './autoActCopy';
import { roomVisibility } from './roomVisibility';

type FlowOption = { id: string; name: string };

type Props = {
  open: boolean;
  room: Room;
  flows: FlowOption[];
  canEdit: boolean;
  /** Owner or admin — clear history only. */
  canClear: boolean;
  onClose: () => void;
  onSave: (input: {
    name?: string;
    visibility?: RoomVisibility;
    autoActPolicy?: RoomAutoActPolicy;
    flowId?: string | null;
  }) => Promise<void>;
  onClearHistory: () => Promise<void>;
  onDelete: () => Promise<void>;
};

export function RoomSettingsDialog({
  open,
  room,
  flows,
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
    roomAutoActPolicyForFlow(room.flowId, room.autoActPolicy ?? 'decide'),
  );
  const [flowId, setFlowId] = useState(room.flowId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(room.name);
    setVisibility(roomVisibility(room));
    setFlowId(room.flowId ?? '');
    setPolicy(roomAutoActPolicyForFlow(room.flowId, room.autoActPolicy ?? 'decide'));
    setError(null);
    setConfirmClear(false);
    setConfirmDelete(false);
  }, [open, room]);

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
        flowId?: string | null;
      } = {};
      if (trimmed !== room.name) patch.name = trimmed;
      if (visibility !== roomVisibility(room)) patch.visibility = visibility;
      const effectivePolicy = roomAutoActPolicyForFlow(
        flowId.trim() ? flowId : null,
        policy,
      );
      if (effectivePolicy !== (room.autoActPolicy ?? 'decide')) {
        patch.autoActPolicy = effectivePolicy;
      }
      if (flowId !== (room.flowId ?? '')) patch.flowId = flowId || null;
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

  function selectFlow(next: string) {
    setFlowId(next);
    if (next.trim()) setPolicy('mention');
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

  const flowSelected = flowId.trim() !== '';
  const shownPolicy = roomAutoActPolicyForFlow(flowSelected ? flowId : null, policy);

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

          <FormControl fullWidth size="small" disabled={!canEdit || busy}>
            <InputLabel id="room-flow-label">Flow</InputLabel>
            <Select
              labelId="room-flow-label"
              label="Flow"
              value={flowId}
              onChange={(e) => selectFlow(e.target.value)}
            >
              <MenuItem value="">None</MenuItem>
              {flows.map((flow) => (
                <MenuItem key={flow.id} value={flow.id}>
                  {flow.name}
                </MenuItem>
              ))}
              {flowId && !flows.some((flow) => flow.id === flowId) ? (
                <MenuItem value={flowId}>{flowId}</MenuItem>
              ) : null}
            </Select>
            <FormHelperText>
              Choose which flow to use, or none. The room only stores that choice. The flow’s
              own code rewrites mentions. A flow locks reply policy to mention.
            </FormHelperText>
          </FormControl>

          <FormControl fullWidth size="small" disabled={!canEdit || busy}>
            <InputLabel id="room-auto-act-policy-label">Reply policy</InputLabel>
            <Select
              labelId="room-auto-act-policy-label"
              label="Reply policy"
              value={shownPolicy}
              onChange={(e) => {
                const next = e.target.value as RoomAutoActPolicy;
                if (flowSelected && next !== 'mention') return;
                setPolicy(next);
              }}
              renderValue={(value) =>
                ROOM_AUTO_ACT_POLICY_OPTIONS.find((o) => o.value === value)?.label ?? value
              }
            >
              {ROOM_AUTO_ACT_POLICY_OPTIONS.map((opt) => (
                <MenuItem
                  key={opt.value}
                  value={opt.value}
                  disabled={flowSelected && opt.value !== 'mention'}
                  sx={{ alignItems: 'flex-start' }}
                >
                  <Box sx={{ py: 0.25, whiteSpace: 'normal' }}>
                    <Typography variant="body2">{opt.label}</Typography>
                    <Typography variant="caption" color="text.secondary" display="block">
                      {opt.hint}
                    </Typography>
                  </Box>
                </MenuItem>
              ))}
            </Select>
            <FormHelperText>
              {flowSelected ? ROOM_FLOW_POLICY_HINT : roomPolicyHint(shownPolicy)}
            </FormHelperText>
          </FormControl>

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
                ? 'Only the room creator can edit name, visibility, reply policy, and flow. You can clear history.'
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
                      Clear history…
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
