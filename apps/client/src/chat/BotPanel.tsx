import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  FormControl,
  InputLabel,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { ActorAutoAct } from '@chatao/protocol';
import { api } from '../api/http';
import type { BotListItem, PublicBotToken } from '../api/types';
import { ink } from '../theme';
import { BOT_AUTO_ACT_OPTIONS } from './autoActCopy';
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
  const [role, setRole] = useState('');
  const [description, setDescription] = useState('');
  const [capabilitiesText, setCapabilitiesText] = useState('');
  const [autoAct, setAutoAct] = useState<ActorAutoAct>('mention');
  const [busy, setBusy] = useState(false);

  const [profileRole, setProfileRole] = useState('');
  const [profileDuty, setProfileDuty] = useState('');
  const [profileCaps, setProfileCaps] = useState('');
  const [profilePolicy, setProfilePolicy] = useState<ActorAutoAct>('mention');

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
    if (!selected) return;
    setProfileRole(selected.role ?? '');
    setProfileDuty(selected.description ?? '');
    setProfileCaps((selected.capabilities ?? []).join(', '));
    setProfilePolicy(selected.autoAct === 'always' ? 'always' : 'mention');
  }, [selectedId, selected]);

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

  function parseCaps(raw: string): string[] {
    return raw
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const caps = parseCaps(capabilitiesText);
    if (!name.trim() || !role.trim() || !description.trim() || caps.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.createBot({
        name: name.trim(),
        role: role.trim(),
        description: description.trim(),
        capabilities: caps,
        autoAct,
        tokenLabel: 'primary',
      });
      setRevealedToken(res.token);
      setTokenWarning(res.warning);
      setName('');
      setRole('');
      setDescription('');
      setCapabilitiesText('');
      setAutoAct('mention');
      setCreating(false);
      const list = await refreshBots();
      setSelectedId(res.bot.id);
      if (!list.some((b) => b.id === res.bot.id)) {
        setBots((prev) => [
          {
            ...res.bot,
            capabilities: res.capabilities,
            role: role.trim(),
            description: description.trim(),
            autoAct,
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

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    if (!selectedId || !selected) return;
    const caps = parseCaps(profileCaps);
    if (!profileRole.trim() || !profileDuty.trim() || caps.length === 0) {
      setError('Role, duty, and at least one capability are required.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.renameBot(selectedId, {
        name: selected.displayName ?? selected.id,
        role: profileRole.trim(),
        description: profileDuty.trim(),
        capabilities: caps,
        autoAct: profilePolicy,
      });
      setBots((prev) =>
        prev.map((b) =>
          b.id === selectedId
            ? {
                ...b,
                ...res.bot,
                role: res.role ?? res.bot.role ?? profileRole.trim(),
                description: res.description ?? profileDuty.trim(),
                capabilities: res.capabilities,
                autoAct: res.autoAct ?? res.bot.autoAct ?? profilePolicy,
              }
            : b,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save bot profile');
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
    role,
    setRole,
    description,
    setDescription,
    capabilitiesText,
    setCapabilitiesText,
    autoAct,
    setAutoAct,
    profileRole,
    setProfileRole,
    profileDuty,
    setProfileDuty,
    profileCaps,
    setProfileCaps,
    profilePolicy,
    setProfilePolicy,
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
    handleSaveProfile,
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
    role,
    setRole,
    description,
    setDescription,
    capabilitiesText,
    setCapabilitiesText,
    autoAct,
    setAutoAct,
    busy,
    handleCreate,
  } = state;
  const createReady =
    Boolean(name.trim()) &&
    Boolean(role.trim()) &&
    Boolean(description.trim()) &&
    capabilitiesText.split(',').some((part) => part.trim());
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
            required
            sx={sidebarFieldSx}
          />
          <TextField
            size="small"
            fullWidth
            placeholder="Role"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            required
            sx={sidebarFieldSx}
          />
          <TextField
            size="small"
            fullWidth
            placeholder="Duty"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
            multiline
            minRows={2}
            sx={sidebarFieldSx}
          />
          <TextField
            size="small"
            fullWidth
            placeholder="Capabilities, commas"
            value={capabilitiesText}
            onChange={(e) => setCapabilitiesText(e.target.value)}
            required
            sx={sidebarFieldSx}
          />
          <TextField
            select
            size="small"
            fullWidth
            label="Reply policy"
            value={autoAct}
            onChange={(e) => setAutoAct(e.target.value as ActorAutoAct)}
            sx={{
              ...sidebarFieldSx,
              '& .MuiSelect-icon': { color: ink.sidebarText },
              '& .MuiSelect-select': { color: ink.sidebarBright },
            }}
          >
            {BOT_AUTO_ACT_OPTIONS.map((opt) => (
              <MenuItem key={opt.value} value={opt.value}>
                {opt.label}
              </MenuItem>
            ))}
          </TextField>
          <Button
            type="submit"
            fullWidth
            variant="contained"
            size="small"
            disabled={busy || !createReady}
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
    profileRole,
    setProfileRole,
    profileDuty,
    setProfileDuty,
    profileCaps,
    setProfileCaps,
    profilePolicy,
    setProfilePolicy,
    handleSaveProfile,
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

                <Box component="form" onSubmit={(e) => void handleSaveProfile(e)}>
                  <Stack spacing={1.5}>
                    <TextField
                      size="small"
                      fullWidth
                      label="Role"
                      value={profileRole}
                      onChange={(e) => setProfileRole(e.target.value)}
                      required
                    />
                    <FormControl size="small" fullWidth>
                      <InputLabel id="bot-reply-policy">Reply policy</InputLabel>
                      <Select
                        labelId="bot-reply-policy"
                        label="Reply policy"
                        value={profilePolicy}
                        onChange={(e) => setProfilePolicy(e.target.value as ActorAutoAct)}
                      >
                        {BOT_AUTO_ACT_OPTIONS.map((opt) => (
                          <MenuItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                    <TextField
                      size="small"
                      fullWidth
                      label="Capabilities"
                      helperText="Comma-separated"
                      value={profileCaps}
                      onChange={(e) => setProfileCaps(e.target.value)}
                      required
                    />
                    <TextField
                      size="small"
                      fullWidth
                      label="Duty"
                      value={profileDuty}
                      onChange={(e) => setProfileDuty(e.target.value)}
                      required
                      multiline
                      minRows={4}
                      maxRows={16}
                    />
                    <Button
                      type="submit"
                      variant="contained"
                      size="small"
                      disabled={
                        busy ||
                        !profileRole.trim() ||
                        !profileDuty.trim() ||
                        !profileCaps.split(',').some((part) => part.trim())
                      }
                      sx={{ alignSelf: 'flex-start' }}
                    >
                      Save profile
                    </Button>
                  </Stack>
                </Box>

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
