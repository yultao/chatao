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
  FormLabel,
  InputLabel,
  MenuItem,
  Radio,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { RoomAutoActPolicy } from '@chatao/protocol';
import type { Room, RoomVisibility } from '../api/types';
import { MANUAL_MODE_HINT, SMART_MODE_HINT, roomPolicyHint } from './autoActCopy';
import {
  MANUAL_MODE_LABEL,
  SMART_CHOICE_OPTIONS,
  SMART_MODE_LABEL,
  collaborationFromRoom,
  collaborationPatch,
  selectManualFlow,
  selectManualMode,
  selectSmartChoice,
  selectSmartMode,
  showManualFlows,
  showSmartChoices,
  smartChoicePolicy,
  type CollaborationDraft,
  type SmartChoice,
} from './roomCollaboration';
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
  const [draft, setDraft] = useState<CollaborationDraft>(() => collaborationFromRoom(room));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(room.name);
    setVisibility(roomVisibility(room));
    setDraft(collaborationFromRoom(room));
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
    const collaboration = collaborationPatch(room, draft);
    if (!collaboration.ok) {
      setError(collaboration.message);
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
      if (collaboration.patch.autoActPolicy) {
        patch.autoActPolicy = collaboration.patch.autoActPolicy;
      }
      if ('flowId' in collaboration.patch) patch.flowId = collaboration.patch.flowId;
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

  const flowChoices = [
    ...flows,
    ...(draft.flowId && !flows.some((flow) => flow.id === draft.flowId)
      ? [{ id: draft.flowId, name: draft.flowId }]
      : []),
  ];
  const smartPolicy: RoomAutoActPolicy = smartChoicePolicy(draft.smartChoice);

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

          <FormControl component="fieldset" disabled={!canEdit || busy} fullWidth>
            <FormLabel component="legend">Collaboration</FormLabel>
            <FormControlLabel
              control={
                <Radio
                  size="small"
                  name="collaboration-mode"
                  value="smart"
                  checked={draft.mode === 'smart'}
                  onChange={() => {
                    setError(null);
                    setDraft((current) => selectSmartMode(current));
                  }}
                />
              }
              label={SMART_MODE_LABEL}
            />
            {showSmartChoices(draft.mode) ? (
              <Box sx={{ pl: 4 }}>
                <FormControl fullWidth size="small" disabled={!canEdit || busy}>
                  <InputLabel id="collaboration-smart-label">Reply policy</InputLabel>
                  <Select
                    labelId="collaboration-smart-label"
                    label="Reply policy"
                    name="collaboration-smart"
                    value={draft.smartChoice}
                    onChange={(e) => {
                      setError(null);
                      setDraft((current) =>
                        selectSmartChoice(current, e.target.value as SmartChoice),
                      );
                    }}
                  >
                    {SMART_CHOICE_OPTIONS.map((opt) => (
                      <MenuItem key={opt.choice} value={opt.choice}>
                        {opt.label}
                      </MenuItem>
                    ))}
                  </Select>
                  <FormHelperText>
                    {roomPolicyHint(smartPolicy)} {SMART_MODE_HINT}
                  </FormHelperText>
                </FormControl>
              </Box>
            ) : null}
            <FormControlLabel
              control={
                <Radio
                  size="small"
                  name="collaboration-mode"
                  value="manual"
                  checked={draft.mode === 'manual'}
                  onChange={() => {
                    setError(null);
                    setDraft((current) => selectManualMode(current));
                  }}
                />
              }
              label={MANUAL_MODE_LABEL}
            />
            {showManualFlows(draft.mode) ? (
              <Box sx={{ pl: 4 }}>
                <FormControl fullWidth size="small" disabled={!canEdit || busy}>
                  <InputLabel id="collaboration-flow-label" shrink>
                    Flow
                  </InputLabel>
                  <Select
                    labelId="collaboration-flow-label"
                    label="Flow"
                    name="collaboration-flow"
                    value={draft.flowId}
                    displayEmpty
                    notched
                    onChange={(e) => {
                      setError(null);
                      setDraft((current) => selectManualFlow(current, e.target.value));
                    }}
                  >
                    <MenuItem value="" disabled>
                      Select a flow
                    </MenuItem>
                    {flowChoices.map((flow) => (
                      <MenuItem key={flow.id} value={flow.id}>
                        {flow.name}
                      </MenuItem>
                    ))}
                  </Select>
                  <FormHelperText>
                    {draft.flowId.trim() ? MANUAL_MODE_HINT : 'A flow id is required.'}
                  </FormHelperText>
                </FormControl>
              </Box>
            ) : null}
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
                ? 'Only the room creator can edit name, visibility, and collaboration. You can clear history.'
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
