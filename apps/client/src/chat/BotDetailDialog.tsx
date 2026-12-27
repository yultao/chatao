import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useState } from 'react';
import { api } from '../api/http';
import type { ActorRef } from '@chatao/protocol';
import { ink } from '../theme';
import { botAutoActCopy } from './autoActCopy';
import { runtimeParamCopy } from './runtimeParamCopy';

type Props = {
  open: boolean;
  bot: ActorRef | null;
  onClose: () => void;
};

/** Bot detail — duty/capabilities read-only; configured model editable (DB-owned). */
export function BotDetailDialog({ open, bot, onClose }: Props) {
  const name = bot?.displayName ?? bot?.id ?? 'Bot';
  const duty = bot?.description?.trim() || null;
  const caps = bot?.capabilities?.filter(Boolean) ?? [];
  const autoAct = botAutoActCopy(bot?.autoAct);
  const runtime = bot?.runtime;
  const runtimeParams = runtime?.params
    ? Object.entries(runtime.params).filter(([, v]) => v !== undefined && v !== '')
    : [];
  const [modelDraft, setModelDraft] = useState('');
  const [savedModel, setSavedModel] = useState<string | undefined>(undefined);
  const [modelError, setModelError] = useState('');
  const [savingModel, setSavingModel] = useState(false);
  useEffect(() => {
    setModelDraft(bot?.model ?? '');
    setSavedModel(bot?.model);
    setModelError('');
  }, [bot?.id, bot?.model, open]);
  const saveModel = async () => {
    if (!bot) return;
    setSavingModel(true);
    setModelError('');
    try {
      const res = await api.renameBot(bot.id, { model: modelDraft.trim() || null });
      setSavedModel(res.bot.model);
      setModelDraft(res.bot.model ?? '');
    } catch (err) {
      setModelError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingModel(false);
    }
  };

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
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {!bot ? (
          <Typography color="text.secondary">No bot selected.</Typography>
        ) : (
          <Stack spacing={2}>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontFamily: 'ui-monospace, monospace' }}
            >
              id: {bot.id}
            </Typography>

            <Box>
              <Typography
                variant="overline"
                color="text.secondary"
                sx={{ letterSpacing: '0.08em' }}
              >
                Runtime
              </Typography>
              {runtime?.implementation ? (
                <Stack spacing={0.75} sx={{ mt: 0.75 }}>
                  <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                    <Chip size="small" label={runtime.implementation} variant="outlined" />
                    {runtime.provider ? (
                      <Chip size="small" label={`provider · ${runtime.provider}`} variant="outlined" />
                    ) : null}
                    <Chip
                      size="small"
                      label={`reported model · ${runtime.model ?? 'default'}`}
                      variant="outlined"
                    />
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

            <Box>
              <Typography
                variant="overline"
                color="text.secondary"
                sx={{ letterSpacing: '0.08em' }}
              >
                Model
              </Typography>
              <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 0.75 }}>
                <TextField
                  size="small"
                  value={modelDraft}
                  onChange={(e) => setModelDraft(e.target.value)}
                  placeholder="default"
                  helperText={
                    modelError ||
                    `Configured model for this bot. Empty = default. Current: ${savedModel ?? 'default'}`
                  }
                  error={Boolean(modelError)}
                  sx={{ minWidth: 260 }}
                />
                <Button
                  variant="outlined"
                  onClick={() => void saveModel()}
                  disabled={savingModel || modelDraft.trim() === (savedModel ?? '')}
                >
                  Save
                </Button>
              </Stack>
            </Box>

            <Box>
              <Typography
                variant="overline"
                color="text.secondary"
                sx={{ letterSpacing: '0.08em' }}
              >
                Reply policy
              </Typography>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.75 }}>
                <Chip size="small" label={autoAct.label} variant="outlined" />
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
                {autoAct.hint}
              </Typography>
            </Box>

            {caps.length ? (
              <Box>
                <Typography
                  variant="overline"
                  color="text.secondary"
                  sx={{ letterSpacing: '0.08em' }}
                >
                  Capabilities
                </Typography>
                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
                  {caps.map((c) => (
                    <Chip key={c} size="small" label={c} variant="outlined" />
                  ))}
                </Stack>
              </Box>
            ) : null}

            <Box>
              <Typography
                variant="overline"
                color="text.secondary"
                sx={{ letterSpacing: '0.08em' }}
              >
                Duty
              </Typography>
              {duty ? (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{
                    mt: 0.75,
                    whiteSpace: 'pre-wrap',
                    lineHeight: 1.55,
                    maxHeight: 360,
                    overflow: 'auto',
                  }}
                >
                  {duty}
                </Typography>
              ) : (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
                  No standing duty / description set.
                </Typography>
              )}
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
