import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { ActorAutoAct, ActorRef } from '@chatao/protocol';
import { api } from '../api/http';
import type { BotListItem } from '../api/types';
import { ink } from '../theme';
import { BOT_AUTO_ACT_OPTIONS, botAutoActCopy } from './autoActCopy';
import { runtimeParamCopy } from './runtimeParamCopy';

/**
 * The one bot detail/edit component, used by the Bots page pane and by
 * the room member dialog (BotDetailDialog below).
 *
 * Owner (`bot.createdBy === viewerId`, matching the server's owner-only
 * PATCH /api/bots/:id) edits name, model, reply policy, capabilities
 * and duty with one Save. Everyone else — including admins who do not
 * own the bot — sees the same fields read-only. Runtime identity is
 * always a read-only section: it is reported by the bot process.
 *
 * Drafts initialise from `bot` on mount; parents key this component by
 * bot id so switching bots resets the form.
 */
export type BotSaveState = { canEdit: boolean; disabled: boolean };

export function BotDetail({
  bot,
  viewerId,
  onSaved,
  formId,
  hideSaveButton = false,
  onSaveStateChange,
}: {
  bot: BotListItem;
  viewerId?: string | null;
  onSaved?: (bot: BotListItem) => void;
  /** Lets a parent render its own submit button (e.g. dialog actions). */
  formId?: string;
  hideSaveButton?: boolean;
  onSaveStateChange?: (state: BotSaveState) => void;
}) {
  const canEdit = Boolean(viewerId && bot.createdBy && bot.createdBy === viewerId);

  const [name, setName] = useState(bot.displayName ?? '');
  const [model, setModel] = useState(bot.model ?? '');
  const [policy, setPolicy] = useState<ActorAutoAct>(
    bot.autoAct === 'always' ? 'always' : 'mention',
  );
  const [capsText, setCapsText] = useState((bot.capabilities ?? []).join(', '));
  const [duty, setDuty] = useState(bot.description ?? '');
  const [baseline, setBaseline] = useState(() => ({
    name: bot.displayName ?? '',
    model: bot.model ?? '',
    policy: (bot.autoAct === 'always' ? 'always' : 'mention') as ActorAutoAct,
    capsText: (bot.capabilities ?? []).join(', '),
    duty: bot.description ?? '',
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const caps = capsText
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const dirty =
    name !== baseline.name ||
    model !== baseline.model ||
    policy !== baseline.policy ||
    capsText !== baseline.capsText ||
    duty !== baseline.duty;
  const valid = Boolean(name.trim()) && Boolean(duty.trim()) && caps.length > 0;

  const runtime = bot.runtime;
  const runtimeParams = runtime?.params
    ? Object.entries(runtime.params).filter(([, v]) => v !== undefined && v !== '')
    : [];

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!canEdit || !valid) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.renameBot(bot.id, {
        name: name.trim(),
        model: model.trim() || null,
        autoAct: policy,
        capabilities: caps,
        description: duty.trim(),
      });
      const updated: BotListItem = {
        ...bot,
        ...res.bot,
        // Explicit: a cleared model is absent from res.bot, and the
        // spread above would otherwise keep the old value.
        model: res.bot.model,
        description: res.description ?? duty.trim(),
        capabilities: res.capabilities,
        autoAct: res.autoAct ?? res.bot.autoAct ?? policy,
        createdBy: res.createdBy ?? res.bot.createdBy ?? bot.createdBy,
        createdAt: res.createdAt ?? res.bot.createdAt ?? bot.createdAt,
      };
      const next = {
        name: updated.displayName ?? '',
        model: updated.model ?? '',
        policy: (updated.autoAct === 'always' ? 'always' : 'mention') as ActorAutoAct,
        capsText: (updated.capabilities ?? []).join(', '),
        duty: updated.description ?? '',
      };
      setName(next.name);
      setModel(next.model);
      setPolicy(next.policy);
      setCapsText(next.capsText);
      setDuty(next.duty);
      setBaseline(next);
      onSaved?.(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save bot');
    } finally {
      setBusy(false);
    }
  }

  const fieldDisabled = !canEdit || busy;
  const saveDisabled = busy || !valid || !dirty;

  useEffect(() => {
    onSaveStateChange?.({ canEdit, disabled: saveDisabled });
  }, [canEdit, saveDisabled, onSaveStateChange]);

  return (
    <Stack spacing={2}>
      {bot.online !== undefined || bot.createdAt ? (
        <Stack direction="row" spacing={0.75} alignItems="center">
          {bot.online !== undefined ? (
            <Box
              component="span"
              sx={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                bgcolor: bot.online ? 'success.main' : 'grey.400',
                flexShrink: 0,
              }}
            />
          ) : null}
          <Typography variant="body2" color="text.secondary">
            {bot.online !== undefined ? (bot.online ? 'Online' : 'Offline') : ''}
            {bot.createdAt
              ? `${bot.online !== undefined ? ' · ' : ''}Created ${formatWhen(bot.createdAt)}`
              : ''}
          </Typography>
        </Stack>
      ) : null}

      {error ? (
        <Alert severity="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      ) : null}
      {!canEdit ? (
        <Alert severity="info">Only the bot owner can edit this bot.</Alert>
      ) : null}

      <Box component="form" id={formId} onSubmit={(e) => void handleSave(e)}>
        <Stack spacing={1.5}>
          <TextField
            size="small"
            fullWidth
            label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            disabled={fieldDisabled}
          />
          <TextField
            size="small"
            fullWidth
            label="Model"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            helperText="Configured model for this bot."
            disabled={fieldDisabled}
          />
          <FormControl size="small" fullWidth disabled={fieldDisabled}>
            <InputLabel id={`bot-reply-policy-${bot.id}`}>Reply policy</InputLabel>
            <Select
              labelId={`bot-reply-policy-${bot.id}`}
              label="Reply policy"
              value={policy}
              onChange={(e) => setPolicy(e.target.value as ActorAutoAct)}
            >
              {BOT_AUTO_ACT_OPTIONS.map((opt) => (
                <MenuItem key={opt.value} value={opt.value}>
                  {opt.label}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <Typography variant="body2" color="text.secondary">
            {botAutoActCopy(policy).hint}
          </Typography>
          <TextField
            size="small"
            fullWidth
            label="Capabilities"
            helperText="Comma-separated"
            value={capsText}
            onChange={(e) => setCapsText(e.target.value)}
            required
            disabled={fieldDisabled}
          />
          <TextField
            size="small"
            fullWidth
            label="Duty"
            value={duty}
            onChange={(e) => setDuty(e.target.value)}
            required
            multiline
            minRows={4}
            maxRows={16}
            disabled={fieldDisabled}
          />
          {canEdit && !hideSaveButton ? (
            <Button
              type="submit"
              variant="contained"
              size="small"
              disabled={saveDisabled}
              sx={{ alignSelf: 'flex-start' }}
            >
              Save
            </Button>
          ) : null}
        </Stack>
      </Box>

      <Box>
        <Typography variant="overline" color="text.secondary" sx={{ letterSpacing: '0.08em' }}>
          Runtime
        </Typography>
        {runtime?.implementation ? (
          <Stack spacing={0.75} sx={{ mt: 0.75 }}>
            <Stack spacing={0.25}>
              <Typography
                variant="body2"
                sx={{ fontFamily: 'ui-monospace, monospace' }}
              >
                Type: {runtime.implementation}
              </Typography>
              <Typography
                variant="body2"
                sx={{ fontFamily: 'ui-monospace, monospace' }}
              >
                Base URL: {runtime.baseUrl ?? ''}
              </Typography>
              <Typography
                variant="body2"
                sx={{ fontFamily: 'ui-monospace, monospace' }}
              >
                Model: {runtime.model ?? ''}
              </Typography>
            </Stack>
            {runtimeParams.length ? (
              <Stack spacing={0.25}>
                {runtimeParams.map(([key, value]) => (
                  <Typography
                    key={key}
                    variant="caption"
                    color="text.secondary"
                    sx={{ fontFamily: 'ui-monospace, monospace' }}
                  >
                    {runtimeParamCopy(key, value)}
                  </Typography>
                ))}
              </Stack>
            ) : null}
            <Typography variant="caption" color="text.secondary">
              Reported by the bot process on register — not editable here.
            </Typography>
          </Stack>
        ) : (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
            No runtime identity reported yet (bot must register while online).
          </Typography>
        )}
      </Box>

      {bot.rooms ? (
        <Box>
          <Typography variant="overline" color="text.secondary" sx={{ letterSpacing: '0.08em' }}>
            Rooms
          </Typography>
          {bot.rooms.length ? (
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
              {bot.rooms.map((room) => (
                <Chip key={room.id} size="small" label={room.name} />
              ))}
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
              Not a member of any room yet.
            </Typography>
          )}
        </Box>
      ) : null}
    </Stack>
  );
}

/**
 * Room member click: dialog chrome around BotDetail. The member
 * ActorRef carries no owner, so fetch GET /api/bots/:id for the full
 * profile (createdBy decides edit vs read-only, plus fresh
 * model/duty/capabilities/rooms). Until it lands — or if it fails —
 * the member snapshot shows read-only.
 */
export function BotDetailDialog({
  open,
  bot,
  viewerId,
  onClose,
  onSaved,
}: {
  open: boolean;
  bot: ActorRef | null;
  viewerId?: string | null;
  onClose: () => void;
  onSaved?: (bot: BotListItem) => void;
}) {
  const [loaded, setLoaded] = useState<BotListItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<BotSaveState>({
    canEdit: false,
    disabled: true,
  });
  const formId = useId();
  const botId = bot?.id ?? null;

  useEffect(() => {
    setLoaded(null);
    setLoadError(null);
    setSaveState({ canEdit: false, disabled: true });
    if (!open || !botId) return;
    let cancelled = false;
    setLoading(true);
    api
      .getBot(botId)
      .then((res) => {
        if (cancelled) return;
        setLoaded({
          ...res.bot,
          description: res.description ?? res.bot.description,
          capabilities: res.capabilities,
          createdBy: res.createdBy ?? res.bot.createdBy,
          createdAt: res.createdAt ?? res.bot.createdAt,
          online: res.online,
          rooms: res.rooms,
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Failed to load bot');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, botId]);

  const shown: BotListItem | null = loaded ?? (bot ? { ...bot, kind: 'bot' } : null);
  const name = shown?.displayName ?? shown?.id ?? 'Bot';

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md" scroll="paper">
      <DialogTitle sx={{ fontFamily: 'var(--chatao-heading-font)', pr: 2 }}>
        <Stack direction="row" spacing={1} alignItems="center">
          <Box component="span">{name}</Box>
          <Typography
            component="span"
            variant="caption"
            sx={{
              color: ink.botAmber,
              fontWeight: 700,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
              fontSize: 10,
            }}
          >
            bot
          </Typography>
          {loading ? <CircularProgress size={16} /> : null}
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {!shown ? (
          <Typography color="text.secondary">No bot selected.</Typography>
        ) : (
          <Stack spacing={2}>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontFamily: 'ui-monospace, monospace' }}
            >
              id: {shown.id}
            </Typography>
            {loadError ? <Alert severity="warning">{loadError}</Alert> : null}
            <BotDetail
              // Remount once the fetched profile lands so drafts and
              // ownership come from it, not the member snapshot.
              key={`${shown.id}:${loaded ? 'loaded' : 'snapshot'}`}
              bot={shown}
              viewerId={viewerId}
              formId={formId}
              hideSaveButton
              onSaveStateChange={setSaveState}
              onSaved={(updated) => {
                setLoaded(updated);
                onSaved?.(updated);
              }}
            />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {shown && saveState.canEdit ? (
          <Button
            type="submit"
            form={formId}
            variant="contained"
            size="small"
            disabled={saveState.disabled}
          >
            Save
          </Button>
        ) : null}
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

function formatWhen(iso: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}
