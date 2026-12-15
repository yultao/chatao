import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { api } from '../api/http';
import type { BotListItem, PublicBotToken } from '../api/types';
import { ink } from '../theme';
import { summarizeBotDuty } from './botSummary';
import { BotPolicyIcon } from './sidebarIcons';
import { DetailHeader } from './DetailHeader';
import {
  SidebarHeaderButton,
  SidebarSection,
  sidebarFieldSx,
  sidebarItemSx,
  sidebarSecondarySx,
} from './SidebarSection';

/** Bots list + detail state, shared by the sidebar section and detail pane.
 *  Loads lazily the first time the BOTS section is opened. */
export function useBotPanel(enabled: boolean) {
  const [bots, setBots] = useState<BotListItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tokens, setTokens] = useState<PublicBotToken[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [tokenWarning, setTokenWarning] = useState<string | null>(null);
  const [newTokenLabel, setNewTokenLabel] = useState('');

  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const selected = bots.find((b) => b.id === selectedId) ?? null;

  const refreshBots = useCallback(async () => {
    const { bots: list } = await api.listBots({ mine: true });
    setBots(list);
    return list;
  }, []);

  const refreshTokens = useCallback(async (botId: string) => {
    const { tokens: list } = await api.listBotTokens(botId, { includeRevoked: true });
    setTokens(list);
  }, []);

  const loadedRef = useRef(false);
  useEffect(() => {
    if (!enabled || loadedRef.current) return;
    loadedRef.current = true;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const list = await refreshBots();
        if (list.length && !selectedId) {
          setSelectedId(list[0]!.id);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load bots');
      } finally {
        setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [enabled, refreshBots]);

  useEffect(() => {
    setRenaming(false);
    setConfirmDelete(false);
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId) {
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
  }, [selectedId, refreshTokens]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.createBot({
        name: name.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        tokenLabel: 'primary',
      });
      setRevealedToken(res.token);
      setTokenWarning(res.warning);
      setName('');
      setDescription('');
      setCreating(false);
      const list = await refreshBots();
      setSelectedId(res.bot.id);
      if (!list.some((b) => b.id === res.bot.id)) {
        setBots((prev) => [
          {
            ...res.bot,
            capabilities: res.capabilities,
            ...(description.trim() ? { description: description.trim() } : {}),
          },
          ...prev,
        ]);
      }
      await refreshTokens(res.bot.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create bot');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateToken() {
    if (!selectedId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.createBotToken(selectedId, {
        ...(newTokenLabel.trim() ? { label: newTokenLabel.trim() } : {}),
      });
      setRevealedToken(res.token);
      setTokenWarning(res.warning);
      setNewTokenLabel('');
      await refreshTokens(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create token');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(tokenId: string) {
    if (!selectedId) return;
    setBusy(true);
    setError(null);
    try {
      await api.revokeBotToken(selectedId, tokenId);
      await refreshTokens(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke token');
    } finally {
      setBusy(false);
    }
  }

  function startRename() {
    if (!selected) return;
    setRenameValue(selected.displayName ?? '');
    setRenaming(true);
  }

  async function handleRename(e: FormEvent) {
    e.preventDefault();
    if (!selectedId || !renameValue.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.renameBot(selectedId, { name: renameValue.trim() });
      setBots((prev) =>
        prev.map((b) =>
          b.id === selectedId
            ? {
                ...b,
                ...res.bot,
                ...(res.description ? { description: res.description } : {}),
                capabilities: res.capabilities,
              }
            : b,
        ),
      );
      setRenaming(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename bot');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteBot() {
    if (!selectedId) return;
    setBusy(true);
    setError(null);
    try {
      const deletedId = selectedId;
      await api.deleteBot(deletedId);
      setConfirmDelete(false);
      setRenaming(false);
      setTokens([]);
      setRevealedToken(null);
      const list = await refreshBots();
      setSelectedId(list[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete bot');
    } finally {
      setBusy(false);
    }
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      /* ignore */
    }
  }

  return {
    bots,
    selected,
    selectedId,
    setSelectedId,
    tokens,
    loading,
    error,
    setError,
    creating,
    setCreating,
    name,
    setName,
    description,
    setDescription,
    busy,
    revealedToken,
    setRevealedToken,
    tokenWarning,
    setTokenWarning,
    newTokenLabel,
    setNewTokenLabel,
    renaming,
    setRenaming,
    renameValue,
    setRenameValue,
    confirmDelete,
    setConfirmDelete,
    handleCreate,
    handleCreateToken,
    handleRevoke,
    startRename,
    handleRename,
    handleDeleteBot,
    copyText,
  };
}

export type BotPanelState = ReturnType<typeof useBotPanel>;

/** BOTS accordion section: header + inline create form + scrolling list. */
export function BotList({
  state,
  expanded,
  onExpand,
  onSelect,
}: {
  state: BotPanelState;
  expanded: boolean;
  onExpand: () => void;
  onSelect?: (id: string) => void;
}) {
  const {
    bots,
    selectedId,
    setSelectedId,
    loading,
    creating,
    setCreating,
    name,
    setName,
    description,
    setDescription,
    busy,
    handleCreate,
  } = state;
  return (
    <SidebarSection
      label="Bots"
      expanded={expanded}
      onExpand={onExpand}
      headerActions={
        <SidebarHeaderButton onClick={() => setCreating((v) => !v)}>
          {creating ? 'Cancel' : 'New'}
        </SidebarHeaderButton>
      }
    >
      {creating ? (
        <Box component="form" onSubmit={handleCreate} sx={{ px: 2, pb: 1.5, flexShrink: 0 }}>
          <TextField
            size="small"
            fullWidth
            placeholder="Bot name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            sx={sidebarFieldSx}
          />
          <TextField
            size="small"
            fullWidth
            placeholder="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            sx={sidebarFieldSx}
          />
          <Button
            type="submit"
            fullWidth
            variant="contained"
            size="small"
            disabled={busy || !name.trim()}
          >
            Create bot
          </Button>
        </Box>
      ) : null}
      {loading ? (
        <Box sx={{ display: 'grid', placeItems: 'center', py: 4, flex: 1 }}>
          <CircularProgress size={22} />
        </Box>
      ) : (
        <List dense disablePadding sx={{ flex: 1, minHeight: 0, overflow: 'auto', px: 1 }}>
          {bots.length === 0 ? (
            <Typography variant="body2" sx={{ px: 1.5, py: 2, opacity: 0.7 }}>
              No bots yet. Create one to get a token.
            </Typography>
          ) : (
            bots.map((bot) => {
              const blurb =
                summarizeBotDuty({ role: bot.role, description: bot.description }) ??
                bot.id;
              return (
                <ListItemButton
                  key={bot.id}
                  selected={bot.id === selectedId}
                  onClick={() => { setSelectedId(bot.id); onSelect?.(bot.id); }}
                  sx={{ ...sidebarItemSx, gap: 1 }}
                >
                  <BotPolicyIcon autoAct={bot.autoAct} />
                  <ListItemText
                    primary={bot.displayName ?? bot.id}
                    secondary={blurb}
                    primaryTypographyProps={{
                      noWrap: true,
                      fontWeight: bot.id === selectedId ? 600 : 500,
                    }}
                    secondaryTypographyProps={{ noWrap: true, sx: sidebarSecondarySx }}
                  />
                </ListItemButton>
              );
            })
          )}
        </List>
      )}
    </SidebarSection>
  );
}

/** Bot detail pane (main area): alerts above, detail scrolls independently. */
export function BotPanel({
  state,
  activeRoomId,
}: {
  state: BotPanelState;
  activeRoomId?: string | null;
}) {
  const {
    selected,
    tokens,
    error,
    setError,
    busy,
    revealedToken,
    setRevealedToken,
    tokenWarning,
    setTokenWarning,
    newTokenLabel,
    setNewTokenLabel,
    renaming,
    setRenaming,
    renameValue,
    setRenameValue,
    confirmDelete,
    setConfirmDelete,
    handleCreateToken,
    handleRevoke,
    startRename,
    handleRename,
    handleDeleteBot,
    copyText,
  } = state;

  return (
    <Box
      sx={{
        height: '100%',
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        bgcolor: 'background.paper',
      }}
    >
      <Box sx={{ flexShrink: 0 }}>
        {error ? (
          <Alert severity="warning" onClose={() => setError(null)} sx={{ borderRadius: 0 }}>
            {error}
          </Alert>
        ) : null}
        {revealedToken ? (
          <Alert
            severity="success"
            sx={{ borderRadius: 0 }}
            onClose={() => {
              setRevealedToken(null);
              setTokenWarning(null);
            }}
          >
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>
              Token (shown once)
            </Typography>
            <Box
              component="code"
              sx={{
                display: 'block',
                p: 1,
                mb: 1,
                bgcolor: 'rgba(15,23,32,0.06)',
                borderRadius: 1,
                fontSize: 12,
                wordBreak: 'break-all',
              }}
            >
              {revealedToken}
            </Box>
            {tokenWarning ? (
              <Typography variant="caption" display="block" sx={{ mb: 1 }}>
                {tokenWarning}
              </Typography>
            ) : null}
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button size="small" variant="outlined" onClick={() => void copyText(revealedToken)}>
                Copy token
              </Button>
              {activeRoomId ? (
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() =>
                    void copyText(
                      `CHATAO_BOT_TOKEN='${revealedToken}' npm run dev:taobot`,
                    )
                  }
                >
                  Copy taobot env
                </Button>
              ) : null}
            </Stack>
            {activeRoomId ? (
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
                Invite the bot into the room from Members, then run taobot with this token (room{' '}
                <Box component="span" sx={{ fontFamily: 'ui-monospace, monospace' }}>
                  {activeRoomId}
                </Box>{' '}
                is auto-joined).
              </Typography>
            ) : null}
          </Alert>
        ) : null}

      </Box>
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', p: 2.5 }}>
        <Box sx={{ width: '100%' }}>
            {!selected ? (
              <Typography color="text.secondary">Select or create a bot.</Typography>
            ) : (
              <Stack spacing={2}>
                <DetailHeader
                  name={selected.displayName ?? selected.id}
                  id={selected.id}
                  renameLabel="Display name"
                  busy={busy}
                  renaming={renaming}
                  renameValue={renameValue}
                  onRenameValueChange={setRenameValue}
                  onStartRename={startRename}
                  onCancelRename={() => setRenaming(false)}
                  onSubmitRename={(e) => void handleRename(e)}
                  confirmDelete={confirmDelete}
                  onConfirmDeleteChange={setConfirmDelete}
                  onDelete={() => void handleDeleteBot()}
                  deleteTitle="Delete bot?"
                  deleteBody={
                    <>
                      Delete{' '}
                      <Box component="span" fontWeight={700}>
                        {selected.displayName ?? selected.id}
                      </Box>
                      ? Active tokens will be revoked and room memberships removed.
                    </>
                  }
                  subheader={
                    <>
                      {selected.role ? (
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                          Role · {selected.role}
                        </Typography>
                      ) : null}
                      <Stack
                        direction="row"
                        spacing={0.75}
                        alignItems="center"
                        sx={{ mt: 0.5 }}
                      >
                        <BotPolicyIcon autoAct={selected.autoAct} tone="paper" />
                        <Typography variant="body2" color="text.secondary">
                          Reply policy ·{' '}
                          {selected.autoAct === 'always'
                            ? 'Always — replies to every human message (unless @ names someone else)'
                            : 'Mention only — replies when @-mentioned'}
                        </Typography>
                      </Stack>
                      {selected.runtime?.implementation ? (
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                          Runtime · {selected.runtime.implementation}
                          {selected.runtime.provider
                            ? ` · ${selected.runtime.provider}`
                            : ''}
                          {selected.runtime.model ? ` · ${selected.runtime.model}` : ''}
                        </Typography>
                      ) : null}
                      <Stack
                        direction="row"
                        spacing={0.75}
                        alignItems="center"
                        sx={{ mt: 0.75 }}
                      >
                        <Box
                          component="span"
                          sx={{
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            bgcolor: selected.online ? 'success.main' : 'grey.400',
                            flexShrink: 0,
                          }}
                        />
                        <Typography variant="body2" color="text.secondary">
                          {selected.online ? 'Online' : 'Offline'}
                          {selected.createdAt
                            ? ` · Created ${formatWhen(selected.createdAt)}`
                            : ''}
                        </Typography>
                      </Stack>
                    </>
                  }
                />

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

                {selected.capabilities?.length ? (
                  <Box>
                    <Typography
                      variant="overline"
                      color="text.secondary"
                      sx={{ letterSpacing: '0.08em' }}
                    >
                      Capabilities
                    </Typography>
                    <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
                      {selected.capabilities.map((cap) => (
                        <Chip key={cap} size="small" label={cap} variant="outlined" />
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
                    Rooms
                  </Typography>
                  {selected.rooms?.length ? (
                    <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
                      {selected.rooms.map((room) => (
                        <Chip key={room.id} size="small" label={room.name} />
                      ))}
                    </Stack>
                  ) : (
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
                      Not a member of any room yet.
                    </Typography>
                  )}
                </Box>

                <Divider />

                <Stack
                  direction="row"
                  alignItems="center"
                  justifyContent="space-between"
                  flexWrap="wrap"
                  useFlexGap
                  spacing={1}
                >
                  <Typography variant="subtitle2" fontWeight={700}>
                    Tokens
                  </Typography>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <TextField
                      size="small"
                      placeholder="Label (optional)"
                      value={newTokenLabel}
                      onChange={(e) => setNewTokenLabel(e.target.value)}
                      sx={{ width: 140 }}
                    />
                    <Button
                      size="small"
                      variant="contained"
                      disabled={busy}
                      onClick={() => void handleCreateToken()}
                    >
                      New token
                    </Button>
                  </Stack>
                </Stack>

                <List dense disablePadding>
                  {tokens.map((t) => (
                    <ListItem
                      key={t.id}
                      secondaryAction={
                        t.active ? (
                          <Button
                            size="small"
                            color="error"
                            disabled={busy}
                            onClick={() => void handleRevoke(t.id)}
                          >
                            Revoke
                          </Button>
                        ) : null
                      }
                      sx={{
                        border: '1px solid',
                        borderColor: 'divider',
                        borderRadius: 1,
                        mb: 1,
                        pr: 10,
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
                      No tokens yet.
                    </Typography>
                  ) : null}
                </List>

                <Alert severity="info" sx={{ bgcolor: 'rgba(15,118,110,0.06)' }}>
                  Secrets are shown once. Invite the bot into a room from the Members pane, then run{' '}
                  <Box component="span" sx={{ fontFamily: 'ui-monospace, monospace', color: ink.sidebar }}>
                    npm run dev:taobot
                  </Box>{' '}
                  with <code>CHATAO_BOT_TOKEN</code> and <code>CHATAO_ROOM_ID</code>.
                </Alert>
              </Stack>
            )}
        </Box>
      </Box>

    </Box>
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
