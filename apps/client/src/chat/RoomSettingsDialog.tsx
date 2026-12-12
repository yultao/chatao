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
import type { ActorRef, RoomAutoActPolicy } from '@chatao/protocol';
import type { Room, RoomVisibility } from '../api/types';
import { ROOM_AUTO_ACT_POLICY_OPTIONS, roomPolicyHint } from './autoActCopy';
import { roomVisibility } from './roomVisibility';

type Props = {
  open: boolean;
  room: Room;
  /** Current room members. Sequence add-list is the bots among these. */
  members: ActorRef[];
  canEdit: boolean;
  /** Owner or admin — clear history only. */
  canClear: boolean;
  onClose: () => void;
  onSave: (input: {
    name?: string;
    visibility?: RoomVisibility;
    autoActPolicy?: RoomAutoActPolicy;
    botSequence?: string[];
  }) => Promise<void>;
  onClearHistory: () => Promise<void>;
  onDelete: () => Promise<void>;
};

function sameSequence(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

export function RoomSettingsDialog({
  open,
  room,
  members,
  canEdit,
  canClear,
  onClose,
  onSave,
  onClearHistory,
  onDelete,
}: Props) {
  const [name, setName] = useState(room.name);
  const [visibility, setVisibility] = useState<RoomVisibility>(roomVisibility(room));
  const [policy, setPolicy] = useState<RoomAutoActPolicy>(room.autoActPolicy ?? 'decide');
  const [sequence, setSequence] = useState<string[]>(room.botSequence ?? []);
  const [addBotId, setAddBotId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(room.name);
    setVisibility(roomVisibility(room));
    setPolicy(room.autoActPolicy ?? 'decide');
    setSequence(room.botSequence ?? []);
    setAddBotId('');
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
        botSequence?: string[];
      } = {};
      if (trimmed !== room.name) patch.name = trimmed;
      if (visibility !== roomVisibility(room)) patch.visibility = visibility;
      if (policy !== (room.autoActPolicy ?? 'decide')) patch.autoActPolicy = policy;
      if (!sameSequence(sequence, room.botSequence ?? [])) patch.botSequence = sequence;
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

  const roomBots = members.filter((member) => member.kind === 'bot');
  const availableBots = roomBots.filter((bot) => !sequence.includes(bot.id));

  function botLabel(id: string): string {
    return members.find((member) => member.id === id)?.displayName?.trim() || id;
  }

  function moveBot(index: number, delta: number) {
    setSequence((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(index, 1);
      if (!item) return prev;
      next.splice(target, 0, item);
      return next;
    });
  }

  function removeBot(id: string) {
    setSequence((prev) => prev.filter((botId) => botId !== id));
  }

  function addBot() {
    if (!addBotId || sequence.includes(addBotId)) return;
    setSequence((prev) => [...prev, addBotId]);
    setAddBotId('');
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

          <FormControl fullWidth size="small" disabled={!canEdit || busy}>
            <InputLabel id="room-auto-act-policy-label">Reply policy</InputLabel>
            <Select
              labelId="room-auto-act-policy-label"
              label="Reply policy"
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
            <FormHelperText>{roomPolicyHint(policy)}</FormHelperText>
          </FormControl>

          <Box>
            <Typography variant="subtitle2">Sequence</Typography>
            <FormHelperText sx={{ mx: 0, mt: 0.5 }}>
              Ordered handoff. Before a bot on this list sends, its mentions become exactly the
              next bot. The last bot’s peer mentions are cleared. Bots not on the list keep their
              model’s mentions. Empty means this room has no sequence.
            </FormHelperText>
            <Stack spacing={1} sx={{ mt: 1.25 }}>
              {sequence.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  No sequence
                </Typography>
              ) : (
                sequence.map((id, index) => (
                  <Stack key={id} spacing={0.25}>
                    <Stack direction="row" spacing={1} alignItems="baseline">
                      <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{ width: 20, flexShrink: 0 }}
                      >
                        {index + 1}
                      </Typography>
                      <Typography variant="body2" sx={{ flex: 1, minWidth: 0, wordBreak: 'break-all' }}>
                        {botLabel(id)}
                      </Typography>
                    </Stack>
                    <Stack direction="row" spacing={0.5} sx={{ pl: 3.5 }}>
                      <Button
                        type="button"
                        size="small"
                        disabled={!canEdit || busy || index === 0}
                        onClick={() => moveBot(index, -1)}
                      >
                        Up
                      </Button>
                      <Button
                        type="button"
                        size="small"
                        disabled={!canEdit || busy || index === sequence.length - 1}
                        onClick={() => moveBot(index, 1)}
                      >
                        Down
                      </Button>
                      <Button
                        type="button"
                        size="small"
                        disabled={!canEdit || busy}
                        onClick={() => removeBot(id)}
                      >
                        Remove
                      </Button>
                    </Stack>
                  </Stack>
                ))
              )}
              {canEdit ? (
                <Stack direction="row" spacing={1} alignItems="center">
                  <FormControl
                    size="small"
                    disabled={busy || availableBots.length === 0}
                    sx={{ flex: 1, minWidth: 0 }}
                  >
                    <InputLabel id="room-sequence-add-label" shrink>
                      Add bot
                    </InputLabel>
                    <Select
                      labelId="room-sequence-add-label"
                      label="Add bot"
                      value={addBotId}
                      displayEmpty
                      notched
                      onChange={(e) => setAddBotId(e.target.value)}
                    >
                      <MenuItem value="">
                        <em>
                          {availableBots.length ? 'Choose a bot' : 'No bots left'}
                        </em>
                      </MenuItem>
                      {availableBots.map((bot) => (
                        <MenuItem key={bot.id} value={bot.id}>
                          {bot.displayName?.trim() || bot.id}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                  <Button
                    type="button"
                    variant="outlined"
                    disabled={busy || !addBotId}
                    onClick={addBot}
                    sx={{ flexShrink: 0 }}
                  >
                    Add
                  </Button>
                </Stack>
              ) : null}
            </Stack>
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
                ? 'Only the room creator can edit name, visibility, reply policy, and sequence. You can clear history.'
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
