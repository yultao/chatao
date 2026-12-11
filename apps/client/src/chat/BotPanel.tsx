import { useCallback, useEffect, useState } from 'react';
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
  Divider,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Stack,
  Typography,
} from '@mui/material';
import { api } from '../api/http';
import type { BotListItem, PublicBotToken } from '../api/types';
import { summarizeBotDuty } from './botSummary';

type Props = {
  open: boolean;
  onClose: () => void;
  /** Kept for call-site compatibility; bot profiles are view-only. */
  activeRoomId?: string | null;
};

/** Read-only browser for bots the user owns — no create/edit/token mutation. */
export function BotPanel({ open, onClose }: Props) {
  const [bots, setBots] = useState<BotListItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tokens, setTokens] = useState<PublicBotToken[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selected = bots.find((b) => b.id === selectedId) ?? null;
  const caps = selected?.capabilities?.filter(Boolean) ?? [];

  const refreshBots = useCallback(async () => {
    const { bots: list } = await api.listBots({ mine: true });
    setBots(list);
    return list;
  }, []);

  const refreshTokens = useCallback(async (botId: string) => {
    const { tokens: list } = await api.listBotTokens(botId, { includeRevoked: true });
    setTokens(list);
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const list = await refreshBots();
        if (cancelled) return;
        if (list.length && !selectedId) {
          setSelectedId(list[0]!.id);
        } else if (selectedId && !list.some((b) => b.id === selectedId)) {
          setSelectedId(list[0]?.id ?? null);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load bots');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, refreshBots]);

  useEffect(() => {
    if (!open || !selectedId) {
      setTokens([]);
      return;
    }
    let cancelled = false;
    async function loadTokens() {
      try {
        await refreshTokens(selectedId!);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load tokens');
      }
    }
    void loadTokens();
    return () => {
      cancelled = true;
    };
  }, [open, selectedId, refreshTokens]);

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md" scroll="paper">
      <DialogTitle sx={{ fontFamily: '"Syne", sans-serif', pr: 6 }}>
        My bots
        <IconButton
          onClick={onClose}
          size="small"
          sx={{ position: 'absolute', right: 12, top: 12 }}
          aria-label="Close"
        >
          ✕
        </IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ p: 0, minHeight: 360 }}>
        {error ? (
          <Alert severity="warning" onClose={() => setError(null)} sx={{ borderRadius: 0 }}>
            {error}
          </Alert>
        ) : null}

        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', sm: '220px 1fr' },
            minHeight: 320,
          }}
        >
          <Box
            sx={{
              borderRight: { sm: '1px solid' },
              borderColor: { sm: 'divider' },
              bgcolor: 'rgba(247,250,252,0.9)',
            }}
          >
            <Stack
              direction="row"
              alignItems="center"
              justifyContent="space-between"
              sx={{ px: 1.5, py: 1 }}
            >
              <Typography variant="overline" sx={{ letterSpacing: '0.1em', color: 'text.secondary' }}>
                Bots
              </Typography>
              <Typography variant="caption" color="text.secondary">
                View only
              </Typography>
            </Stack>

            {loading ? (
              <Box sx={{ display: 'grid', placeItems: 'center', py: 4 }}>
                <CircularProgress size={22} />
              </Box>
            ) : (
              <List dense disablePadding>
                {bots.length === 0 ? (
                  <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 2 }}>
                    No bots registered yet. Bot profiles are managed outside this UI.
                  </Typography>
                ) : (
                  bots.map((bot) => {
                    const blurb =
                      summarizeBotDuty({
                        role: bot.role,
                        description: bot.description,
                      }) ?? bot.id;
                    return (
                      <ListItemButton
                        key={bot.id}
                        selected={bot.id === selectedId}
                        onClick={() => setSelectedId(bot.id)}
                      >
                        <ListItemText
                          primary={bot.displayName ?? bot.id}
                          secondary={blurb}
                          primaryTypographyProps={{ fontWeight: 600, noWrap: true }}
                          secondaryTypographyProps={{ noWrap: true, fontSize: 11 }}
                        />
                      </ListItemButton>
                    );
                  })
                )}
              </List>
            )}
          </Box>

          <Box sx={{ p: 2 }}>
            {!selected ? (
              <Typography color="text.secondary">Select a bot to view its profile.</Typography>
            ) : (
              <Stack spacing={2}>
                <Box>
                  <Typography variant="h6" sx={{ fontFamily: '"Syne", sans-serif' }}>
                    {selected.displayName ?? selected.id}
                  </Typography>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ fontFamily: 'ui-monospace, monospace' }}
                  >
                    {selected.id}
                  </Typography>
                  {selected.role ? (
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                      Role · {selected.role}
                    </Typography>
                  ) : null}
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
                  {selected.description?.trim() ? (
                    <Typography
                      variant="body2"
                      color="text.secondary"
                      sx={{
                        mt: 0.75,
                        whiteSpace: 'pre-wrap',
                        lineHeight: 1.55,
                        maxHeight: 220,
                        overflow: 'auto',
                      }}
                    >
                      {selected.description}
                    </Typography>
                  ) : (
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
                      No standing duty / description set.
                    </Typography>
                  )}
                </Box>

                <Divider />

                <Typography variant="subtitle2" fontWeight={700}>
                  Tokens
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ mt: -1.25 }}>
                  Token create / rotate is disabled here. Prefixes below are display-only.
                </Typography>

                <List dense disablePadding>
                  {tokens.map((t) => (
                    <ListItem
                      key={t.id}
                      sx={{
                        border: '1px solid',
                        borderColor: 'divider',
                        borderRadius: 1,
                        mb: 1,
                      }}
                    >
                      <ListItemText
                        primary={
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Typography
                              variant="body2"
                              sx={{ fontFamily: 'ui-monospace, monospace' }}
                            >
                              {t.tokenPrefix}…
                            </Typography>
                            <Chip
                              size="small"
                              label={t.active ? 'active' : 'revoked'}
                              color={t.active ? 'success' : 'default'}
                              sx={{ height: 20, fontSize: 11 }}
                            />
                            {t.label ? (
                              <Chip size="small" label={t.label} variant="outlined" sx={{ height: 20 }} />
                            ) : null}
                          </Stack>
                        }
                        secondary={`Created ${formatWhen(t.createdAt)}${
                          t.revokedAt ? ` · revoked ${formatWhen(t.revokedAt)}` : ''
                        }`}
                      />
                    </ListItem>
                  ))}
                  {tokens.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">
                      No tokens on record.
                    </Typography>
                  ) : null}
                </List>

                <Alert severity="info" sx={{ bgcolor: 'rgba(15,118,110,0.06)' }}>
                  Invite an existing bot into a room from the Members pane. Bot profiles and secrets
                  are not edited in this UI.
                </Alert>
              </Stack>
            )}
          </Box>
        </Box>
      </DialogContent>
      <DialogActions>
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
