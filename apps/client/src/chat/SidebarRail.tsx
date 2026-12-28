import { useMemo, type ReactNode } from 'react';
import { Avatar, Box, IconButton, Tooltip, Typography } from '@mui/material';
import type { Flow, Room, UserRole } from '../api/types';
import { usePlainAppearance } from '../appearance';
import { ink } from '../theme';
import { privateRoomKind } from './roomVisibility';
import { sortRooms } from './roomOrder';
import { titleCaseRoomName } from './roomTitle';
import {
  PrivateRoomIcon,
  RoomStrategyIcon,
  SidebarChevron,
  SidebarNavIcon,
} from './sidebarIcons';

type Section = 'rooms' | 'flows' | 'bots';

type Props = {
  rooms: Room[];
  flows: Flow[];
  activeRoomId: string | null;
  section: Section;
  viewerId?: string;
  viewerRole?: UserRole;
  userLabel: string;
  userAvatarUrl?: string | null;
  onExpand: () => void;
  onSelectRoom: (roomId: string) => void;
  onOpenFlows: () => void;
  onOpenBots: () => void;
  onOpenProfile: () => void;
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

function railButtonSx(selected: boolean) {
  return {
    width: 40,
    height: 40,
    flexShrink: 0,
    borderRadius: 1.5,
    color: ink.sidebarBright,
    bgcolor: selected ? ink.sidebarMuted : 'transparent',
    boxShadow: selected ? `inset 3px 0 0 ${ink.accent}` : 'none',
    '&:hover': {
      bgcolor: selected ? ink.sidebarMuted : 'var(--chatao-accent-soft)',
    },
  };
}

function RailButton({
  label,
  selected = false,
  pressed,
  onClick,
  children,
}: {
  label: string;
  selected?: boolean;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip title={label} placement="right">
      <IconButton
        aria-label={label}
        aria-current={selected ? 'true' : undefined}
        aria-pressed={pressed}
        onClick={onClick}
        sx={railButtonSx(selected || Boolean(pressed))}
      >
        {children}
      </IconButton>
    </Tooltip>
  );
}

/** Collapsed left column: room strategy glyphs, plus the Flows and Bots switches. */
export function SidebarRail({
  rooms,
  flows,
  activeRoomId,
  section,
  viewerId,
  viewerRole,
  userLabel,
  userAvatarUrl,
  onExpand,
  onSelectRoom,
  onOpenFlows,
  onOpenBots,
  onOpenProfile,
}: Props) {
  const plain = usePlainAppearance();
  const { primaryRooms, othersPrivateRooms } = useMemo(() => {
    const ordered = sortRooms(rooms);
    if (viewerRole !== 'admin') {
      return { primaryRooms: ordered, othersPrivateRooms: [] as Room[] };
    }
    const primary: Room[] = [];
    const others: Room[] = [];
    for (const room of ordered) {
      if (privateRoomKind(room, viewerId) === 'others') others.push(room);
      else primary.push(room);
    }
    return { primaryRooms: primary, othersPrivateRooms: others };
  }, [rooms, viewerId, viewerRole]);

  function renderRoom(room: Room) {
    const name = titleCaseRoomName(room.name);
    const isPrivate = room.visibility === 'private';
    return (
      <RailButton
        key={room.id}
        label={isPrivate ? `${name} · Private` : name}
        selected={room.id === activeRoomId}
        onClick={() => onSelectRoom(room.id)}
      >
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center' }}>
          <RoomStrategyIcon
            flowId={room.flowId}
            autoActPolicy={room.autoActPolicy}
            graph={flows.find((flow) => flow.id === room.flowId)?.graph}
            tooltip={false}
          />
          {isPrivate ? <PrivateRoomIcon tooltip={false} /> : null}
        </Box>
      </RailButton>
    );
  }

  return (
    <Box
      data-sidebar="rooms"
      data-expanded="false"
      sx={{
        height: '100%',
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        bgcolor: ink.sidebar,
        color: ink.sidebarText,
      }}
    >
      <Box sx={{ display: 'flex', justifyContent: 'center', pt: 1.5, pb: 0.5, flexShrink: 0 }}>
        <Tooltip title="Expand sidebar" placement="right">
          <IconButton
            aria-label="Expand sidebar"
            aria-expanded={false}
            onClick={onExpand}
            sx={{
              width: 40,
              height: 40,
              color: ink.accent,
              '&:hover': { bgcolor: 'var(--chatao-accent-soft)' },
            }}
          >
            <SidebarChevron direction="right" />
          </IconButton>
        </Tooltip>
      </Box>

      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 0.5,
          py: 0.5,
        }}
      >
        {primaryRooms.map(renderRoom)}
        {othersPrivateRooms.length > 0 ? (
          <Box
            aria-hidden
            sx={{
              width: 18,
              borderTop: '1px solid var(--chatao-sidebar-border)',
              my: 0.5,
              flexShrink: 0,
            }}
          />
        ) : null}
        {othersPrivateRooms.map(renderRoom)}
      </Box>

      <Box
        sx={{
          flexShrink: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 0.5,
          py: 1,
          borderTop: '1px solid var(--chatao-sidebar-border)',
        }}
      >
        <RailButton label="Flows" pressed={section === 'flows'} onClick={onOpenFlows}>
          <SidebarNavIcon kind="flows" />
        </RailButton>
        <RailButton label="Bots" pressed={section === 'bots'} onClick={onOpenBots}>
          <SidebarNavIcon kind="bots" />
        </RailButton>
        <Tooltip title={userLabel || 'Profile'} placement="right">
          <IconButton
            aria-label={userLabel ? `Profile, ${userLabel}` : 'Profile'}
            onClick={onOpenProfile}
            sx={railButtonSx(false)}
          >
            {plain ? (
              <Typography variant="caption" fontWeight={600} sx={{ color: ink.sidebarText }}>
                {initials(userLabel)}
              </Typography>
            ) : (
            <Avatar
              src={userAvatarUrl ?? undefined}
              alt=""
              sx={{
                width: 28,
                height: 28,
                fontSize: 11,
                bgcolor: ink.sidebarMuted,
                color: ink.sidebarBright,
              }}
            >
              {initials(userLabel)}
            </Avatar>
            )}
          </IconButton>
        </Tooltip>
      </Box>
    </Box>
  );
}
