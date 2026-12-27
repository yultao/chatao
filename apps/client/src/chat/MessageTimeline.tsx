import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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
import type { ActorRef, EventNewPayload, RoomMessage } from '@chatao/protocol';
import { usePlainAppearance } from '../appearance';
import { ink } from '../theme';
import { botAvatarSx } from './sidebarIcons';
import { timelineAfterCollapse } from './timelineCollapse';
import {
  inProgressCards,
  isAssistantStreamEvent,
  isThinkingStreamEvent,
  statusLabel,
  streamTextFromEvent,
  thinkingTextFromEvent,
} from './botStatus';
import { CollaborationTimelineDialog } from './CollaborationTimelineDialog';
import { MessageMarkdown } from './MessageMarkdown';
import { MessageAttachments } from './MessageAttachments';
import { shouldFollowTimeline, timelineDistanceFromBottom } from './timelineFollow';

type Props = {
  roomName: string;
  roomId?: string;
  messages: RoomMessage[];
  liveEvents: EventNewPayload[];
  /** Bots that decided to act on a message, keyed by message id. */
  wakeAcks?: Record<string, ActorRef[]>;
  onOpenSettings?: () => void;
  /** Delete one message, or that message and every earlier one. */
  onDeleteMessage?: (messageId: string, scope: 'one' | 'earlier') => Promise<void>;
  /** Narrow layout only: opens the members drawer. */
  onOpenMembers?: () => void;
  /** Room creator/admin only: clear history. Menu item hidden when absent. */
  onClearHistory?: () => Promise<void>;
  /** Desktop chat-pane control: hide both sidebars, or show each rail as it was. */
  sidebarFocus?: ReactNode;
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

const actionIconStroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

function ActionGlyph({ children }: { children: ReactNode }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      style={{ display: 'block' }}
    >
      {children}
    </svg>
  );
}

function CopyGlyph() {
  return (
    <ActionGlyph>
      <rect x="9" y="9" width="11" height="11" rx="1.75" {...actionIconStroke} />
      <path
        d="M15 9V6.75A1.75 1.75 0 0 0 13.25 5H6.75A1.75 1.75 0 0 0 5 6.75v6.5A1.75 1.75 0 0 0 6.75 15H9"
        {...actionIconStroke}
      />
    </ActionGlyph>
  );
}

function CopiedGlyph() {
  return (
    <ActionGlyph>
      <path d="M5 12.5 9.5 17 19 7.5" {...actionIconStroke} />
    </ActionGlyph>
  );
}

function DeleteGlyph() {
  return (
    <ActionGlyph>
      <path d="M5 7.5h14" {...actionIconStroke} />
      <path d="M9.5 7.5V5.8c0-.7.55-1.3 1.25-1.3h2.5c.7 0 1.25.6 1.25 1.3V7.5" {...actionIconStroke} />
      <path d="M7.2 7.5 8.05 18.3a1.4 1.4 0 0 0 1.4 1.25h5.1a1.4 1.4 0 0 0 1.4-1.25L16.8 7.5" {...actionIconStroke} />
      <path d="M10.4 11.2v5M13.6 11.2v5" {...actionIconStroke} />
    </ActionGlyph>
  );
}

/** This message and every earlier one: a short thread swept into a bin. */
function DeleteEarlierGlyph() {
  return (
    <ActionGlyph>
      <path d="M2.75 9h8M2.75 13h6.25M2.75 17h8" {...actionIconStroke} />
      <path d="M14 7.25h7" {...actionIconStroke} />
      <path d="M16.15 7.25V6.1c0-.45.35-.85.85-.85h1.9c.5 0 .85.4.85.85v1.15" {...actionIconStroke} />
      <path d="M15.15 7.5 15.7 17.15a1.1 1.1 0 0 0 1.1 1h2.3a1.1 1.1 0 0 0 1.1-1l.55-9.65" {...actionIconStroke} />
    </ActionGlyph>
  );
}

/** Fold the earlier thread up. The bar is this message. */
function CollapseEarlierGlyph() {
  return (
    <ActionGlyph>
      <path d="M3 8h8M3 12h6.25" {...actionIconStroke} />
      <path d="M15.25 15.25 18.25 12.25 21.25 15.25" {...actionIconStroke} />
      <path d="M3 16.5h18" {...actionIconStroke} />
    </ActionGlyph>
  );
}

/** Bring the earlier thread back. */
function ExpandEarlierGlyph() {
  return (
    <ActionGlyph>
      <path d="M3 16h8M3 12h6.25" {...actionIconStroke} />
      <path d="M15.25 8.75 18.25 11.75 21.25 8.75" {...actionIconStroke} />
      <path d="M3 7.5h18" {...actionIconStroke} />
    </ActionGlyph>
  );
}

const messageActionSx = {
  p: 0.5,
  color: 'text.secondary',
} as const;

/**
 * Inner stream body (thinking / assistant draft) with stick-to-bottom:
 * follows new text only while the reader is at the bottom; scrolling up
 * stops following, scrolling back to the bottom resumes it.
 */
function StickToBottom({
  children,
  sx,
}: {
  children: ReactNode;
  sx?: React.ComponentProps<typeof Box>['sx'];
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const followRef = useRef(true);

  function handleScroll() {
    const el = ref.current;
    if (!el) return;
    followRef.current = shouldFollowTimeline(timelineDistanceFromBottom(el));
  }

  // Runs after every render: content growth while following pins to the
  // newest text; growth while scrolled away leaves the reader alone.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !followRef.current) return;
    el.scrollTop = el.scrollHeight;
  });

  return (
    <Box ref={ref} onScroll={handleScroll} sx={{ overflow: 'auto', ...sx }}>
      {children}
    </Box>
  );
}

export function MessageTimeline({
  roomName,
  roomId,
  messages,
  liveEvents,
  wakeAcks,
  onOpenSettings,
  onDeleteMessage,
  onOpenMembers,
  onClearHistory,
  sidebarFocus,
}: Props) {
  const plain = usePlainAppearance();
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const followStreamRef = useRef(true);
  const [collabOpen, setCollabOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const [deleteOne, setDeleteOne] = useState<RoomMessage | null>(null);
  const [deleteEarlier, setDeleteEarlier] = useState<RoomMessage | null>(null);
  const [deleteOneBusy, setDeleteOneBusy] = useState(false);
  const [deleteEarlierBusy, setDeleteEarlierBusy] = useState(false);
  const [deleteOneError, setDeleteOneError] = useState<string | null>(null);
  const [deleteEarlierError, setDeleteEarlierError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  /** Timeline-only hide. Does not delete messages or change what bots receive. */
  const [collapsedBeforeId, setCollapsedBeforeId] = useState<string | null>(null);
  const collapseScrollRef = useRef<{ id: string; top: number } | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuOpen = Boolean(menuAnchor);
  const visibleMessages = timelineAfterCollapse(messages, collapsedBeforeId);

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

  function handleScrollerScroll() {
    const el = scrollerRef.current;
    if (!el) return;
    // Stick-to-bottom: following only while at (or near) the bottom.
    // Programmatic scrolls to the bottom keep this true on their own.
    followStreamRef.current = shouldFollowTimeline(timelineDistanceFromBottom(el));
  }

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el || !followStreamRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, liveStreamSig]);

  useLayoutEffect(() => {
    const pending = collapseScrollRef.current;
    const scroller = scrollerRef.current;
    if (!pending || !scroller) return;
    collapseScrollRef.current = null;
    const button = scroller.querySelector<HTMLElement>(
      `[data-collapse-for="${CSS.escape(pending.id)}"]`,
    );
    if (!button) return;
    const delta = button.getBoundingClientRect().top - pending.top;
    if (Math.abs(delta) < 1) return;
    scroller.scrollTop += delta;
  }, [collapsedBeforeId]);

  useEffect(() => {
    setCollapsedBeforeId(null);
  }, [roomId]);

  useEffect(() => {
    if (!collapsedBeforeId) return;
    if (!messages.some((message) => message.id === collapsedBeforeId)) {
      setCollapsedBeforeId(null);
    }
  }, [messages, collapsedBeforeId]);

  useEffect(() => {
    return () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
  }, []);

  function toggleCollapseEarlier(messageId: string, button: HTMLElement) {
    collapseScrollRef.current = {
      id: messageId,
      top: button.getBoundingClientRect().top,
    };
    setCollapsedBeforeId((current) => (current === messageId ? null : messageId));
  }

  async function copyMessage(message: RoomMessage) {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopyError(null);
      setCopiedId(message.id);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => {
        setCopiedId((current) => (current === message.id ? null : current));
      }, 1500);
    } catch (err) {
      setCopyError(err instanceof Error ? err.message : 'Could not copy');
    }
  }

  async function confirmDeleteOne() {
    if (!deleteOne || !onDeleteMessage) return;
    setDeleteOneBusy(true);
    setDeleteOneError(null);
    try {
      await onDeleteMessage(deleteOne.id, 'one');
      setDeleteOne(null);
    } catch (err) {
      setDeleteOneError(err instanceof Error ? err.message : 'Failed to delete message');
    } finally {
      setDeleteOneBusy(false);
    }
  }

  async function confirmDeleteEarlier() {
    if (!deleteEarlier || !onDeleteMessage) return;
    setDeleteEarlierBusy(true);
    setDeleteEarlierError(null);
    try {
      await onDeleteMessage(deleteEarlier.id, 'earlier');
      setDeleteEarlier(null);
    } catch (err) {
      setDeleteEarlierError(err instanceof Error ? err.message : 'Failed to delete messages');
    } finally {
      setDeleteEarlierBusy(false);
    }
  }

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
          gridTemplateColumns: '1fr auto',
          alignItems: 'center',
          columnGap: 1,
          px: 2.5,
          py: 1.75,
          borderBottom: '1px solid',
          borderColor: 'divider',
          bgcolor: ink.panelBg,
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h6" sx={{ letterSpacing: '-0.02em' }} noWrap>
            {roomName}
          </Typography>
        </Box>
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
          {sidebarFocus}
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

      <Dialog
        open={Boolean(deleteOne)}
        onClose={deleteOneBusy ? undefined : () => setDeleteOne(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Delete this message?</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <DialogContentText>
              Delete this message in {roomName}? It is removed for everyone.
            </DialogContentText>
            {deleteOneError ? <Alert severity="error">{deleteOneError}</Alert> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={deleteOneBusy} onClick={() => setDeleteOne(null)}>
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={deleteOneBusy}
            onClick={() => void confirmDeleteOne()}
          >
            Delete
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={Boolean(deleteEarlier)}
        onClose={deleteEarlierBusy ? undefined : () => setDeleteEarlier(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Delete this and earlier messages?</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <DialogContentText>
              Delete this message and every earlier message in {roomName}? Later messages stay.
            </DialogContentText>
            {deleteEarlierError ? <Alert severity="error">{deleteEarlierError}</Alert> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={deleteEarlierBusy} onClick={() => setDeleteEarlier(null)}>
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={deleteEarlierBusy}
            onClick={() => void confirmDeleteEarlier()}
          >
            Delete earlier
          </Button>
        </DialogActions>
      </Dialog>

      {copyError ? (
        <Alert severity="warning" onClose={() => setCopyError(null)} sx={{ borderRadius: 0 }}>
          {copyError}
        </Alert>
      ) : null}

      <Box
        ref={scrollerRef}
        onScroll={handleScrollerScroll}
        sx={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          px: { xs: 1.5, sm: 2.5 },
          py: 2,
          // Plain: bare paper, no dot grid — a document, not a chat surface.
          backgroundImage: plain
            ? 'none'
            : `
            radial-gradient(circle at 1px 1px, var(--chatao-dot-grid) 1px, transparent 0)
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
            {visibleMessages.map((m) => {
              const name = m.sender.displayName ?? m.sender.id;
              const isBot = m.sender.kind === 'bot';
              const collapsedHere = collapsedBeforeId === m.id;
              return (
                <Stack key={m.id} direction="row" spacing={1.25} alignItems="flex-start">
                  {plain ? null : (
                  <Avatar
                    src={m.sender.avatarUrl}
                    sx={{
                      width: 36,
                      height: 36,
                      fontSize: 13,
                      mt: 0.25,
                      ...(isBot ? botAvatarSx : { bgcolor: ink.humanAvatarBg, color: '#fff' }),
                    }}
                  >
                    {initials(name)}
                  </Avatar>
                  )}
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
                    <MessageAttachments attachments={m.attachments ?? []} />
                    {!plain && (wakeAcks?.[m.id]?.length ?? 0) > 0 ? (
                      <Stack
                        direction="row"
                        spacing={0.5}
                        sx={{ mt: 0.75 }}
                        aria-label="Bots that took this message"
                      >
                        {wakeAcks![m.id]!.map((actor) => {
                          const label = actor.displayName ?? actor.id;
                          return (
                            <Avatar
                              key={actor.id}
                              src={actor.avatarUrl}
                              title={label}
                              alt={label}
                              sx={{
                                width: 18,
                                height: 18,
                                fontSize: 9,
                                ...botAvatarSx,
                              }}
                            >
                              {initials(label)}
                            </Avatar>
                          );
                        })}
                      </Stack>
                    ) : null}
                    <Stack direction="row" spacing={0.25} sx={{ mt: 0.25 }}>
                      <IconButton
                        size="small"
                        aria-label="Copy"
                        title="Copy"
                        onClick={() => void copyMessage(m)}
                        sx={{
                          ...messageActionSx,
                          color: copiedId === m.id ? 'success.main' : 'text.secondary',
                        }}
                      >
                        {copiedId === m.id ? <CopiedGlyph /> : <CopyGlyph />}
                      </IconButton>
                      <IconButton
                        size="small"
                        aria-label="Delete"
                        title="Delete"
                        onClick={() => {
                          setDeleteOneError(null);
                          setDeleteOne(m);
                        }}
                        sx={messageActionSx}
                      >
                        <DeleteGlyph />
                      </IconButton>
                      <IconButton
                        size="small"
                        aria-label="Delete earlier"
                        title="Delete earlier"
                        onClick={() => {
                          setDeleteEarlierError(null);
                          setDeleteEarlier(m);
                        }}
                        sx={messageActionSx}
                      >
                        <DeleteEarlierGlyph />
                      </IconButton>
                      <IconButton
                        size="small"
                        data-collapse-for={m.id}
                        aria-label={collapsedHere ? 'Expand earlier' : 'Collapse earlier'}
                        aria-pressed={collapsedHere}
                        title={collapsedHere ? 'Expand earlier' : 'Collapse earlier'}
                        onClick={(event) => toggleCollapseEarlier(m.id, event.currentTarget)}
                        sx={messageActionSx}
                      >
                        {collapsedHere ? <ExpandEarlierGlyph /> : <CollapseEarlierGlyph />}
                      </IconButton>
                    </Stack>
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
              // Thinking accumulated so far stays visible through the tool
              // phase instead of vanishing until the next thinking segment.
              const preservedThinking = toolBusy ? thinkingTextFromEvent(ev) : undefined;
              const streamBody = thinkingKind
                ? streamTextFromEvent(ev) || ev.summary || 'Thinking…'
                : streaming
                  ? streamTextFromEvent(ev)
                  : toolBusy
                    ? preservedThinking || ev.summary || streamTextFromEvent(ev)
                    : undefined;
              const thinkingBody = thinkingKind || thinkingStream || Boolean(preservedThinking);
              const label = statusLabel(ev.kind, assistantStream);
              const showCaret = thinkingStream || assistantStream || thinkingKind;
              return (
                <Box
                  key={ev.actor.id}
                  sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 0.5,
                    px: plain ? 0 : 1.25,
                    py: 0.75,
                    borderRadius: plain ? 0 : 1,
                    bgcolor: plain
                      ? 'transparent'
                      : thinkingKind || thinkingStream
                        ? 'var(--chatao-stream-bg-strong)'
                        : 'var(--chatao-stream-bg)',
                    border: plain ? 'none' : '1px solid var(--chatao-stream-border)',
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
                    <Typography variant="caption" fontWeight={600} color="primary.main">
                      {ev.actor.displayName ?? ev.actor.id} · {label}
                      {(!streamBody || preservedThinking) && ev.summary
                        ? ` — ${ev.summary}`
                        : ''}
                    </Typography>
                  </Box>
                  {streamBody && assistantStream ? (
                    <StickToBottom
                      sx={{
                        maxHeight: 320,
                        pl: 2,
                        color: 'text.primary',
                      }}
                    >
                      <MessageMarkdown text={streamBody} streaming />
                      {showCaret ? (
                        <Box
                          component="span"
                          sx={{
                            display: 'inline-block',
                            width: '0.55em',
                            height: '1em',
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
                    </StickToBottom>
                  ) : streamBody ? (
                    <StickToBottom
                      sx={{ maxHeight: thinkingBody ? 220 : 140, pl: 2 }}
                    >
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
                        color: thinkingBody ? 'text.secondary' : 'text.primary',
                      }}
                    >
                      {/* Thinking/tool chrome stays plain text; assistant stream renders Markdown above. */}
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
                    </StickToBottom>
                  ) : null}
                </Box>
              );
            })}
          </Stack>
        ) : null}
      </Box>
    </Box>
  );
}
