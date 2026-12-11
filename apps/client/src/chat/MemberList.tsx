import type { ReactNode } from 'react';
import {
  Avatar,
  Box,
  Button,
  List,
  ListItem,
  ListItemAvatar,
  ListItemButton,
  ListItemText,
  Stack,
  Typography,
} from '@mui/material';
import type { ActorRef, PresenceStatus } from '@chatao/protocol';
import { ink } from '../theme';
import {
  isActiveKind,
  statusLabel,
  type BotRuntimeStatus,
} from './botStatus';
import { summarizeBotDuty } from './botSummary';

type Props = {
  members: ActorRef[];
  presence: Record<string, PresenceStatus>;
  botStatus: Record<string, BotRuntimeStatus>;
  onInviteBot?: () => void;
  /** Open bot detail (full duty) — list rows stay summarized. */
  onOpenBot?: (bot: ActorRef) => void;
  roomReady?: boolean;
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

function presenceDot(status: PresenceStatus | undefined): string {
  if (status === 'online') return '#2dd4bf';
  if (status === 'away') return '#f59e0b';
  return '#64748b';
}

export function MemberList({
  members,
  presence,
  botStatus,
  onInviteBot,
  onOpenBot,
  roomReady = false,
}: Props) {
  const humans = members.filter((m) => m.kind === 'user');
  const bots = members.filter((m) => m.kind === 'bot');

  return (
    <Box
      sx={{
        height: '100%',
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        borderLeft: '1px solid',
        borderColor: 'divider',
        bgcolor: 'rgba(247,250,252,0.85)',
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        sx={{ px: 2, pt: 2.5, pb: 1 }}
      >
        <Typography
          variant="overline"
          sx={{ letterSpacing: '0.12em', color: 'text.secondary', lineHeight: 1 }}
        >
          Members
        </Typography>
        {onInviteBot ? (
          <Button size="small" disabled={!roomReady} onClick={onInviteBot} sx={{ minWidth: 0 }}>
            Invite bot
          </Button>
        ) : null}
      </Stack>

      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', px: 0.5 }}>
        <Section title={`People · ${humans.length}`}>
          {humans.map((m) => (
            <MemberRow
              key={m.id}
              member={m}
              presence={presence[m.id]}
            />
          ))}
        </Section>
        <Section title={`Bots · ${bots.length}`}>
          {bots.map((m) => (
            <MemberRow
              key={m.id}
              member={m}
              presence={presence[m.id]}
              runtime={botStatus[m.id]}
              onOpen={onOpenBot ? () => onOpenBot(m) : undefined}
            />
          ))}
        </Section>
        {members.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
            Join a room to see who’s here.
          </Typography>
        ) : null}
      </Box>
    </Box>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box sx={{ mb: 1.5 }}>
      <Typography
        variant="caption"
        sx={{ px: 2, display: 'block', mb: 0.5, color: 'text.secondary', fontWeight: 600 }}
      >
        {title}
      </Typography>
      <List dense disablePadding>
        {children}
      </List>
    </Box>
  );
}

function MemberRow({
  member,
  presence,
  runtime,
  onOpen,
}: {
  member: ActorRef;
  presence?: PresenceStatus;
  runtime?: BotRuntimeStatus;
  onOpen?: () => void;
}) {
  const name = member.displayName ?? member.id;
  const active = runtime && isActiveKind(runtime.kind);
  const showBadge = runtime && (active || runtime.kind === 'completed' || runtime.kind === 'failed');
  const discoveryLine =
    member.kind === 'bot'
      ? summarizeBotDuty({ role: member.role, description: member.description })
      : null;

  const body = (
    <>
      <ListItemAvatar sx={{ minWidth: 44 }}>
        <Box sx={{ position: 'relative', width: 36 }}>
          <Avatar
            src={member.avatarUrl}
            sx={{
              width: 36,
              height: 36,
              fontSize: 13,
              bgcolor: member.kind === 'bot' ? ink.botAmber : ink.sidebar,
              color: member.kind === 'bot' ? '#111' : '#fff',
            }}
          >
            {initials(name)}
          </Avatar>
          <Box
            sx={{
              position: 'absolute',
              right: -1,
              bottom: -1,
              width: 10,
              height: 10,
              borderRadius: '50%',
              bgcolor: presenceDot(presence),
              border: '2px solid #f7fafc',
            }}
          />
        </Box>
      </ListItemAvatar>
      <ListItemText
        primary={
          <Stack direction="row" spacing={0.75} alignItems="center">
            <Typography variant="body2" fontWeight={600} noWrap>
              {name}
            </Typography>
            {member.kind === 'bot' ? (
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
            ) : null}
          </Stack>
        }
        secondary={
          <Stack spacing={0.25}>
            {discoveryLine ? (
              <Typography
                component="span"
                variant="caption"
                color="text.secondary"
                noWrap
                sx={{ display: 'block' }}
              >
                {discoveryLine}
              </Typography>
            ) : null}
            {showBadge ? (
              <Typography
                component="span"
                variant="caption"
                sx={{
                  color: active ? 'primary.main' : 'text.secondary',
                  fontWeight: 600,
                }}
              >
                {statusLabel(
                  runtime.kind,
                  Boolean(runtime.streamText) && runtime.kind !== 'thinking',
                )}
                {runtime.kind === 'thinking' && runtime.thinkingText
                  ? ` · ${runtime.thinkingText.length > 48 ? `…${runtime.thinkingText.slice(-48)}` : runtime.thinkingText}`
                  : runtime.streamText
                    ? ` · ${runtime.streamText.length > 48 ? `…${runtime.streamText.slice(-48)}` : runtime.streamText}`
                    : runtime.thinkingText
                      ? ` · ${runtime.thinkingText.length > 48 ? `…${runtime.thinkingText.slice(-48)}` : runtime.thinkingText}`
                      : runtime.summary
                        ? ` · ${runtime.summary}`
                        : ''}
              </Typography>
            ) : (
              <Typography component="span" variant="caption" color="text.secondary">
                {presence === 'online' ? 'Online' : presence === 'away' ? 'Away' : 'Offline'}
              </Typography>
            )}
          </Stack>
        }
      />
    </>
  );

  if (onOpen) {
    return (
      <ListItemButton
        alignItems="flex-start"
        onClick={onOpen}
        sx={{ py: 0.75 }}
        aria-label={`Open ${name} details`}
      >
        {body}
      </ListItemButton>
    );
  }

  return (
    <ListItem alignItems="flex-start" sx={{ py: 0.75 }}>
      {body}
    </ListItem>
  );
}
