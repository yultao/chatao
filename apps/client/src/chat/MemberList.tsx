import { useState, type ReactNode } from 'react';
import {
  Avatar,
  Box,
  Button,
  IconButton,
  List,
  ListItem,
  ListItemAvatar,
  ListItemButton,
  ListItemText,
  Menu,
  MenuItem,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import type { ActorRef, PresenceStatus } from '@chatao/protocol';
import { usePlainAppearance } from '../appearance';
import { ink } from '../theme';
import { botAvatarSx, InviteGlyph, SidebarChevron } from './sidebarIcons';
import {
  isActiveKind,
  statusLabel,
  type BotRuntimeStatus,
} from './botStatus';
import { summarizeBotDuty } from './botSummary';
import { showRemoveMemberAction } from './memberMenu';

type Props = {
  members: ActorRef[];
  presence: Record<string, PresenceStatus>;
  botStatus: Record<string, BotRuntimeStatus>;
  onInviteBot?: () => void;
  /** Open bot detail (full duty) — list rows stay summarized. */
  onOpenBot?: (bot: ActorRef) => void;
  roomReady?: boolean;
  viewerId?: string;
  /** Owner or admin. The remove item stays hidden for the signed-in user. */
  canManage?: boolean;
  onRemoveMember?: (member: ActorRef) => void;
  /** Icon rail: avatars only. Names stay on the expanded list. */
  collapsed?: boolean;
  /** Desktop control that expands or collapses this column. */
  onToggleCollapsed?: () => void;
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

function presenceDot(status: PresenceStatus | undefined, plain = false): string {
  // Plain is monochrome: presence reads by darkness, not hue.
  if (plain) {
    if (status === 'online') return 'var(--mui-palette-text-secondary)';
    if (status === 'away') return 'var(--mui-palette-text-disabled)';
    return 'var(--mui-palette-divider)';
  }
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
  viewerId,
  canManage = false,
  onRemoveMember,
  collapsed = false,
  onToggleCollapsed,
}: Props) {
  const humans = members.filter((m) => m.kind === 'user');
  const bots = members.filter((m) => m.kind === 'bot');

  if (collapsed) {
    return (
      <Box data-sidebar="members" data-expanded="false" sx={memberColumnSx}>
        <Stack alignItems="center" spacing={0.5} sx={{ pt: 1.5, pb: 0.5, flexShrink: 0 }}>
          {onToggleCollapsed ? (
            <Tooltip title="Expand members" placement="left">
              <IconButton
                size="small"
                aria-label="Expand members"
                aria-expanded={false}
                onClick={onToggleCollapsed}
                sx={{ color: 'primary.main' }}
              >
                <SidebarChevron direction="left" />
              </IconButton>
            </Tooltip>
          ) : null}
          {onInviteBot ? (
            <Tooltip title="Invite" placement="left">
              <Box component="span" sx={{ display: 'inline-flex' }}>
                <IconButton
                  size="small"
                  aria-label="Invite"
                  disabled={!roomReady}
                  onClick={onInviteBot}
                  sx={{ color: 'primary.main' }}
                >
                  <InviteGlyph />
                </IconButton>
              </Box>
            </Tooltip>
          ) : null}
        </Stack>
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            overflow: 'auto',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 0.75,
            py: 1,
          }}
        >
          {humans.map((m) => (
            <MemberRailAvatar key={m.id} member={m} presence={presence[m.id]} />
          ))}
          {humans.length > 0 && bots.length > 0 ? (
            <Box
              aria-hidden
              sx={{
                width: 18,
                borderTop: '1px solid',
                borderColor: 'divider',
                my: 0.25,
                flexShrink: 0,
              }}
            />
          ) : null}
          {bots.map((m) => (
            <MemberRailAvatar
              key={m.id}
              member={m}
              presence={presence[m.id]}
              onClick={onOpenBot ? () => onOpenBot(m) : undefined}
            />
          ))}
        </Box>
      </Box>
    );
  }

  return (
    <Box data-sidebar="members" data-expanded="true" sx={memberColumnSx}>
      {onToggleCollapsed ? (
        <Box sx={{ display: 'flex', justifyContent: 'flex-start', pl: 0.25, pt: 0.75, flexShrink: 0 }}>
          <Tooltip title="Collapse members" placement="left">
            <IconButton
              size="small"
              aria-label="Collapse members"
              aria-expanded
              onClick={onToggleCollapsed}
              sx={{ color: 'primary.main' }}
            >
              <SidebarChevron direction="right" />
            </IconButton>
          </Tooltip>
        </Box>
      ) : null}
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        sx={{ px: 2, pt: onToggleCollapsed ? 0.5 : 2.5, pb: 1, flexShrink: 0 }}
      >
        <Typography
          variant="overline"
          sx={{ letterSpacing: '0.12em', color: 'text.secondary', lineHeight: 1 }}
        >
          Members
        </Typography>
        {onInviteBot ? (
          <Button size="small" disabled={!roomReady} onClick={onInviteBot} sx={{ minWidth: 0 }}>
            Invite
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
              canRemove={showRemoveMemberAction(canManage, viewerId, m.id)}
              onRemove={onRemoveMember ? () => onRemoveMember(m) : undefined}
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
              canRemove={showRemoveMemberAction(canManage, viewerId, m.id)}
              onRemove={onRemoveMember ? () => onRemoveMember(m) : undefined}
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

const memberColumnSx = {
  height: '100%',
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  borderLeft: '1px solid',
  borderColor: 'divider',
  bgcolor: ink.panelBg,
} as const;

function MemberAvatar({
  member,
  presence,
  size = 36,
}: {
  member: ActorRef;
  presence?: PresenceStatus;
  size?: number;
}) {
  const plain = usePlainAppearance();
  const name = member.displayName ?? member.id;
  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <Avatar
        src={member.avatarUrl}
        alt=""
        sx={{
          width: size,
          height: size,
          fontSize: size < 32 ? 11 : 13,
          ...(member.kind === 'bot' ? botAvatarSx : { bgcolor: ink.humanAvatarBg, color: '#fff' }),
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
          bgcolor: presenceDot(presence, plain),
          border: '2px solid',
          borderColor: 'background.paper',
        }}
      />
    </Box>
  );
}

function MemberRailAvatar({
  member,
  presence,
  onClick,
}: {
  member: ActorRef;
  presence?: PresenceStatus;
  onClick?: () => void;
}) {
  const plain = usePlainAppearance();
  const name = member.displayName ?? member.id;
  // Plain: no avatar circle. The rail is avatars-only, so keep bare
  // initials text (plus presence dot) as the identifier.
  const avatar = plain ? (
    <Box sx={{ position: 'relative', display: 'grid', placeItems: 'center' }}>
      <Typography variant="caption" fontWeight={600} color="text.secondary">
        {initials(name)}
      </Typography>
      <Box
        sx={{
          position: 'absolute',
          right: -7,
          bottom: -2,
          width: 7,
          height: 7,
          borderRadius: '50%',
          bgcolor: presence === 'online' ? 'text.secondary' : 'grey.400',
        }}
      />
    </Box>
  ) : (
    <MemberAvatar member={member} presence={presence} />
  );
  if (!onClick) {
    return (
      <Tooltip title={name} placement="left">
        <Box
          role="img"
          aria-label={name}
          sx={{ width: 40, height: 40, display: 'grid', placeItems: 'center', flexShrink: 0 }}
        >
          {avatar}
        </Box>
      </Tooltip>
    );
  }
  return (
    <Tooltip title={name} placement="left">
      <IconButton
        aria-label={name}
        onClick={onClick}
        sx={{ width: 40, height: 40, p: 0, flexShrink: 0 }}
      >
        {avatar}
      </IconButton>
    </Tooltip>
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

function VerticalDots() {
  return (
    <Box
      component="svg"
      width={16}
      height={16}
      viewBox="0 0 24 24"
      aria-hidden
      fill="currentColor"
    >
      <circle cx="12" cy="5" r="1.7" />
      <circle cx="12" cy="12" r="1.7" />
      <circle cx="12" cy="19" r="1.7" />
    </Box>
  );
}

function MemberRow({
  member,
  presence,
  runtime,
  onOpen,
  canRemove,
  onRemove,
}: {
  member: ActorRef;
  presence?: PresenceStatus;
  runtime?: BotRuntimeStatus;
  onOpen?: () => void;
  canRemove?: boolean;
  onRemove?: () => void;
}) {
  const plain = usePlainAppearance();
  const name = member.displayName ?? member.id;
  const active = runtime && isActiveKind(runtime.kind);
  const showBadge = runtime && (active || runtime.kind === 'completed' || runtime.kind === 'failed');
  const discoveryLine =
    member.kind === 'bot'
      ? summarizeBotDuty({ description: member.description })
      : null;

  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const showMenu = Boolean(canRemove && onRemove);

  const actionButton = showMenu ? (
    <IconButton
      size="small"
      edge="end"
      aria-label={`Actions for ${name}`}
      onClick={(event) => {
        event.stopPropagation();
        setMenuAnchor(event.currentTarget);
      }}
    >
      <VerticalDots />
    </IconButton>
  ) : undefined;

  const menu = showMenu ? (
    <Menu
      anchorEl={menuAnchor}
      open={Boolean(menuAnchor)}
      onClose={() => setMenuAnchor(null)}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      transformOrigin={{ vertical: 'top', horizontal: 'right' }}
    >
      <MenuItem
        onClick={() => {
          setMenuAnchor(null);
          onRemove?.();
        }}
      >
        Remove from room
      </MenuItem>
    </Menu>
  ) : null;

  const body = (
    <>
      {plain ? null : (
        <ListItemAvatar sx={{ minWidth: 44 }}>
          <MemberAvatar member={member} presence={presence} />
        </ListItemAvatar>
      )}
      <ListItemText
        primary={
          <Stack direction="row" spacing={0.75} alignItems="center">
            {plain ? (
              <Box
                aria-hidden
                sx={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  flexShrink: 0,
                  bgcolor: presence === 'online' ? 'text.secondary' : 'grey.400',
                }}
              />
            ) : null}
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
      <ListItem
        alignItems="flex-start"
        disablePadding
        secondaryAction={actionButton}
        sx={{ py: 0.25 }}
      >
        <ListItemButton
          alignItems="flex-start"
          onClick={onOpen}
          sx={{ py: 0.75, pr: showMenu ? 6 : undefined }}
          aria-label={`Open ${name} details`}
        >
          {body}
        </ListItemButton>
        {menu}
      </ListItem>
    );
  }

  return (
    <ListItem
      alignItems="flex-start"
      secondaryAction={actionButton}
      sx={{ py: 0.75, pr: showMenu ? 6 : undefined }}
    >
      {body}
      {menu}
    </ListItem>
  );
}
