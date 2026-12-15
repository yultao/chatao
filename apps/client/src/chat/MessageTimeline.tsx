import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  Typography,
} from '@mui/material';
import type { EventNewPayload, RoomMessage } from '@chatao/protocol';
import { ink } from '../theme';
import {
  inProgressCards,
  isAssistantStreamEvent,
  isThinkingStreamEvent,
  statusLabel,
  streamTextFromEvent,
} from './botStatus';
import { CollaborationTimelineDialog } from './CollaborationTimelineDialog';
import { MessageMarkdown } from './MessageMarkdown';

type Props = {
  roomName: string;
  roomId?: string;
  /** Current active bot display name for this viewer; empty when none. */
  activeBotName?: string | null;
  messages: RoomMessage[];
  liveEvents: EventNewPayload[];
  onOpenSettings?: () => void;
  /** Narrow layout only: opens the members drawer. */
  onOpenMembers?: () => void;
  /** Room creator/admin only: clear history. Menu item hidden when absent. */
  onClearHistory?: () => Promise<void>;
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

function formatTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

export function MessageTimeline({
  roomName,
  roomId,
  activeBotName,
  messages,
  liveEvents,
  onOpenSettings,
  onOpenMembers,
  onClearHistory,
}: Props) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [collabOpen, setCollabOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const menuOpen = Boolean(menuAnchor);

  function closeMenu() {
    setMenuAnchor(null);
  }

  async function handleClearHistory() {
    if (!onClearHistory) return;
    setClearBusy(true);
    setClearError(null);
    try {
      await onClearHistory();
      setConfirmClear(false);
    } catch (err) {
      // Handler also surfaces the error in the chat pane; keep dialog open to retry.
      setClearError(err instanceof Error ? err.message : 'Failed to clear history');
    } finally {
      setClearBusy(false);
    }
  }
  const activeEvents = inProgressCards(liveEvents);
  // Re-scroll as thinking/status bodies grow (event count alone may stay flat).
  const liveStreamSig = activeEvents
    .map((e) => `${e.eventId}:${streamTextFromEvent(e)?.length ?? 0}:${e.summary ?? ''}`)
    .join('|');

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, liveStreamSig]);

  const botLabel = activeBotName?.trim() ? activeBotName.trim() : null;

  return (
    <Box
      sx={{
        height: '100%',
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        overflow: 'hidden',
      }}
    >
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: '1fr auto 1fr',
          alignItems: 'center',
          columnGap: 1,
          px: 2.5,
          py: 1.75,
          borderBottom: '1px solid',
          borderColor: 'divider',
          bgcolor: 'rgba(247,250,252,0.9)',
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h6" sx={{ letterSpacing: '-0.02em' }} noWrap>
            {roomName}
          </Typography>
          {roomId ? (
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontFamily: 'ui-monospace, monospace' }}
              title="Use as CHATAO_ROOM_ID for taobot"
            >
              {roomId}
            </Typography>
          ) : null}
        </Box>
        <Typography
          variant="subtitle1"
          fontWeight={600}
          noWrap
          sx={{
            justifySelf: 'center',
            maxWidth: { xs: '36vw', sm: '40vw' },
            letterSpacing: '-0.01em',
            color: botLabel ? 'text.primary' : 'transparent',
            userSelect: botLabel ? 'auto' : 'none',
          }}
          aria-label={botLabel ? `Active bot ${botLabel}` : undefined}
          title={botLabel ?? undefined}
        >
          {botLabel ?? '\u00a0'}
        </Typography>
        <Box sx={{ justifySelf: 'end', flexShrink: 0, display: 'flex', alignItems: 'center' }}>
          {onOpenMembers ? (
            <Button size="small" onClick={onOpenMembers} sx={{ minWidth: 0 }}>
              Members
            </Button>
          ) : null}
          <IconButton
            size="small"
            aria-label="Room menu"
            aria-haspopup="true"
            aria-expanded={menuOpen ? 'true' : undefined}
            aria-controls={menuOpen ? 'room-header-menu' : undefined}
            onClick={(event) => setMenuAnchor(event.currentTarget)}
            sx={{ color: 'text.primary' }}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              aria-hidden="true"
              focusable="false"
              style={{ display: 'block' }}
            >
              <circle cx="12" cy="5" r="1.75" fill="currentColor" />
              <circle cx="12" cy="12" r="1.75" fill="currentColor" />
              <circle cx="12" cy="19" r="1.75" fill="currentColor" />
            </svg>
          </IconButton>
          <Menu
            id="room-header-menu"
            anchorEl={menuAnchor}
            open={menuOpen}
            onClose={closeMenu}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
          >
            {onOpenSettings ? (
              <MenuItem
                onClick={() => {
                  closeMenu();
                  onOpenSettings();
                }}
              >
                Settings
              </MenuItem>
            ) : null}
            <MenuItem
              onClick={() => {
                closeMenu();
                setCollabOpen(true);
              }}
            >
              Timelines
            </MenuItem>
            {onClearHistory ? (
              <MenuItem
                onClick={() => {
                  closeMenu();
                  setClearError(null);
                  setConfirmClear(true);
                }}
              >
                Clear
              </MenuItem>
            ) : null}
          </Menu>
        </Box>
      </Box>

      <CollaborationTimelineDialog
        open={collabOpen}
        roomName={roomName}
        messages={messages}
        onClose={() => setCollabOpen(false)}
      />

      <Dialog
        open={confirmClear}
        onClose={clearBusy ? undefined : () => setConfirmClear(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Clear history?</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <DialogContentText>
              Clear history in {roomName}? Messages are deleted for everyone.
            </DialogContentText>
            {clearError ? <Alert severity="error">{clearError}</Alert> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={clearBusy} onClick={() => setConfirmClear(false)}>
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={clearBusy}
            onClick={() => void handleClearHistory()}
          >
            Clear
          </Button>
        </DialogActions>
      </Dialog>

      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          px: { xs: 1.5, sm: 2.5 },
          py: 2,
          backgroundImage: `
            radial-gradient(circle at 1px 1px, rgba(15,23,32,0.05) 1px, transparent 0)
          `,
          backgroundSize: '18px 18px',
        }}
      >
        {messages.length === 0 ? (
          <Typography color="text.secondary" sx={{ mt: 4, textAlign: 'center' }}>
            No messages yet. Say hello — or @mention a bot.
          </Typography>
        ) : (
          <Stack spacing={2}>
            {messages.map((m) => {
              const name = m.sender.displayName ?? m.sender.id;
              const isBot = m.sender.kind === 'bot';
              return (
                <Stack key={m.id} direction="row" spacing={1.25} alignItems="flex-start">
                  <Avatar
                    src={m.sender.avatarUrl}
                    sx={{
                      width: 36,
                      height: 36,
                      fontSize: 13,
                      bgcolor: isBot ? ink.botAmber : ink.sidebar,
                      color: isBot ? '#111' : '#fff',
                      mt: 0.25,
                    }}
                  >
                    {initials(name)}
                  </Avatar>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Stack direction="row" spacing={1} alignItems="baseline">
                      <Typography variant="subtitle2" fontWeight={700}>
                        {name}
                      </Typography>
                      {isBot ? (
                        <Typography
                          variant="caption"
                          sx={{
                            color: ink.botAmber,
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            letterSpacing: '0.05em',
                            fontSize: 10,
                          }}
                        >
                          bot
                        </Typography>
                      ) : null}
                      <Typography variant="caption" color="text.secondary">
                        {formatTime(m.createdAt)}
                      </Typography>
                    </Stack>
                    <MessageMarkdown text={m.text} mentions={m.mentions} />
                  </Box>
                </Stack>
              );
            })}
          </Stack>
        )}

        {activeEvents.length > 0 ? (
          <Stack spacing={1} sx={{ mt: 2.5 }}>
            {activeEvents.map((ev) => {
              const thinkingKind = ev.kind === 'thinking';
              const thinkingStream = isThinkingStreamEvent(ev);
              const assistantStream = isAssistantStreamEvent(ev);
              const toolBusy = ev.kind === 'tool_call' || ev.kind === 'tool_result';
              const streaming = thinkingStream || assistantStream;
              // Thinking always gets a visible body — model may emit no thinking_delta
              // (common on Ollama / models without extended thinking).
              const streamBody = thinkingKind
                ? streamTextFromEvent(ev) || ev.summary || 'Thinking…'
                : streaming
                  ? streamTextFromEvent(ev)
                  : toolBusy
                    ? ev.summary || streamTextFromEvent(ev)
                    : undefined;
              const label = statusLabel(ev.kind, assistantStream);
              const showCaret = thinkingStream || assistantStream || thinkingKind;
              return (
                <Box
                  key={ev.actor.id}
                  sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 0.5,
                    px: 1.25,
                    py: 0.75,
                    borderRadius: 1,
                    bgcolor:
                      thinkingKind || thinkingStream
                        ? 'rgba(15,118,110,0.12)'
                        : 'rgba(15,118,110,0.08)',
                    border: '1px solid rgba(15,118,110,0.18)',
                    maxWidth: '100%',
                  }}
                >
                  <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
                    <Box
                      sx={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        bgcolor: 'primary.main',
                        animation: 'chataoPulse 1.2s ease-in-out infinite',
                        '@keyframes chataoPulse': {
                          '0%, 100%': { opacity: 0.35, transform: 'scale(0.85)' },
                          '50%': { opacity: 1, transform: 'scale(1)' },
                        },
                      }}
                    />
                    <Typography variant="caption" fontWeight={600} color="primary.dark">
                      {ev.actor.displayName ?? ev.actor.id} · {label}
                      {!streamBody && ev.summary ? ` — ${ev.summary}` : ''}
                    </Typography>
                  </Box>
                  {streamBody ? (
                    <Typography
                      variant="body2"
                      component="pre"
                      sx={{
                        m: 0,
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                        fontSize: 12,
                        lineHeight: 1.45,
                        color:
                          thinkingKind || thinkingStream
                            ? 'text.secondary'
                            : 'text.primary',
                        maxHeight: thinkingKind || thinkingStream ? 220 : 140,
                        overflow: 'auto',
                        pl: 2,
                      }}
                    >
                      {/* Plain text only — never Markdown — keeps runtime chrome XSS-safe. */}
                      {streamBody}
                      {showCaret ? (
                        <Box
                          component="span"
                          sx={{
                            display: 'inline-block',
                            width: '0.55em',
                            height: '1em',
                            ml: 0.25,
                            bgcolor: 'primary.main',
                            verticalAlign: 'text-bottom',
                            animation: 'chataoCaret 1s steps(1) infinite',
                            '@keyframes chataoCaret': {
                              '0%, 50%': { opacity: 1 },
                              '50.01%, 100%': { opacity: 0 },
                            },
                          }}
                        />
                      ) : null}
                    </Typography>
                  ) : null}
                </Box>
              );
            })}
          </Stack>
        ) : null}
        <div ref={bottomRef} />
      </Box>
    </Box>
  );
}
