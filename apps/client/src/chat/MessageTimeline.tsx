import { useEffect, useRef, type ReactNode } from 'react';
import { Avatar, Box, Button, Stack, Typography } from '@mui/material';
import type { EventNewPayload, RoomMessage } from '@chatao/protocol';
import { ink } from '../theme';
import { isActiveKind, isStreamDeltaEvent, statusLabel, streamTextFromEvent } from './botStatus';

type Props = {
  roomName: string;
  roomId?: string;
  messages: RoomMessage[];
  liveEvents: EventNewPayload[];
  wsLabel: string;
  onOpenSettings?: () => void;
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

/** Render message text with @mentions highlighted using structured ranges when present. */
function MessageBody({ message }: { message: RoomMessage }) {
  const mentions = message.mentions ?? [];
  if (!mentions.some((m) => m.range)) {
    return (
      <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
        {message.text}
      </Typography>
    );
  }

  const ranges = mentions
    .filter((m) => m.range)
    .map((m) => ({ ...m.range!, mention: m }))
    .sort((a, b) => a.start - b.start);

  const parts: ReactNode[] = [];
  let cursor = 0;
  ranges.forEach((r, i) => {
    if (r.start > cursor) {
      parts.push(<span key={`t-${i}`}>{message.text.slice(cursor, r.start)}</span>);
    }
    parts.push(
      <Box
        key={`m-${i}`}
        component="span"
        sx={{
          color: r.mention.kind === 'bot' ? '#b45309' : 'primary.dark',
          fontWeight: 600,
          bgcolor: r.mention.kind === 'bot' ? 'rgba(245,158,11,0.15)' : 'rgba(15,118,110,0.12)',
          px: 0.4,
          borderRadius: 0.75,
        }}
      >
        {message.text.slice(r.start, r.end)}
      </Box>,
    );
    cursor = r.end;
  });
  if (cursor < message.text.length) {
    parts.push(<span key="tail">{message.text.slice(cursor)}</span>);
  }

  return (
    <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
      {parts}
    </Typography>
  );
}

export function MessageTimeline({
  roomName,
  roomId,
  messages,
  liveEvents,
  wsLabel,
  onOpenSettings,
}: Props) {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, liveEvents.length]);

  const activeEvents = liveEvents.filter((e) => isActiveKind(e.kind));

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
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        spacing={1}
        sx={{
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
        <Stack direction="row" alignItems="center" spacing={1} sx={{ flexShrink: 0 }}>
          <Typography variant="caption" color="text.secondary">
            {wsLabel}
          </Typography>
          {onOpenSettings ? (
            <Button size="small" onClick={onOpenSettings} sx={{ minWidth: 0, px: 1 }}>
              Settings
            </Button>
          ) : null}
        </Stack>
      </Stack>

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
                    <MessageBody message={m} />
                  </Box>
                </Stack>
              );
            })}
          </Stack>
        )}

        {activeEvents.length > 0 ? (
          <Stack spacing={1} sx={{ mt: 2.5 }}>
            {activeEvents.map((ev) => {
              const streaming = isStreamDeltaEvent(ev);
              const streamBody = streaming ? streamTextFromEvent(ev) : undefined;
              return (
                <Box
                  key={ev.eventId}
                  sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 0.5,
                    px: 1.25,
                    py: 0.75,
                    borderRadius: 1,
                    bgcolor: 'rgba(15,118,110,0.08)',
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
                      {ev.actor.displayName ?? ev.actor.id} · {statusLabel(ev.kind, streaming)}
                      {!streaming && ev.summary ? ` — ${ev.summary}` : ''}
                    </Typography>
                  </Box>
                  {streamBody ? (
                    <Typography
                      variant="body2"
                      sx={{
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                        fontSize: 12,
                        lineHeight: 1.45,
                        color: 'text.primary',
                        maxHeight: 140,
                        overflow: 'auto',
                        pl: 2,
                      }}
                    >
                      {streamBody}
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
