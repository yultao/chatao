import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Drawer,
  IconButton,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import type {
  ActorRef,
  EventNewPayload,
  MessageMention,
  PresenceStatus,
  RoomAutoActPolicy,
  RoomMessage,
} from '@chatao/protocol';
import { api } from '../api/http';
import type { Flow, Room, RoomVisibility } from '../api/types';
import { RoomSocket, type WsStatus } from '../api/ws';
import { useAuth } from '../auth/AuthContext';
import { randomUuid } from '../uuid';
import {
  applyBotEvent,
  dropInProgressEvents,
  dropInProgressStatus,
  isActiveKind,
  mergeLiveBotEvents,
  wakeTargetMessageId,
  type BotRuntimeStatus,
} from './botStatus';

type RoomRuntimeChrome = {
  liveEvents: EventNewPayload[];
  botStatus: Record<string, BotRuntimeStatus>;
};

function applyActiveEvents(
  events: EventNewPayload[],
): { liveEvents: EventNewPayload[]; botStatus: Record<string, BotRuntimeStatus> } {
  let liveEvents: EventNewPayload[] = [];
  let botStatus: Record<string, BotRuntimeStatus> = {};
  for (const ev of events) {
    if (!isActiveKind(ev.kind)) continue;
    liveEvents = mergeLiveBotEvents(liveEvents, ev);
    botStatus = applyBotEvent(botStatus, ev);
  }
  return { liveEvents, botStatus };
}
import { nextActiveBotLabel, type ActiveBotLabel } from './activeBot';
import { BotDetailDialog } from './BotDetail';
import { BotList, BotPanel, useBotPanel } from './BotPanel';
import { Composer } from './Composer';
import { InviteBotDialog } from './InviteBotDialog';
import { MemberList } from './MemberList';
import { MessageTimeline } from './MessageTimeline';
import { FlowList, FlowsPage } from './FlowsPage';
import { RoomList } from './RoomList';
import {
  pickStartupRoomId,
  readLastRoomId,
  sortRooms,
  writeLastRoomId,
} from './roomOrder';
import { RoomSettingsDialog } from './RoomSettingsDialog';
import { SidebarRail } from './SidebarRail';
import { SidebarChevron, SidebarFocusIcon, iconTone } from './sidebarIcons';
import {
  LEFT_SIDEBAR_EXPANDED_KEY,
  RIGHT_SIDEBAR_EXPANDED_KEY,
  browserStorage,
  cycleSidebarsHidden,
  persistSidebarFocus,
  readSidebarChrome,
  shouldExitSidebarFocusOnEscape,
  sidebarColumnWidth,
  writeSidebarExpanded,
} from './sidebarRails';
import { UserProfileDialog } from './UserProfileDialog';
import { ink } from '../theme';

type Section = 'rooms' | 'flows' | 'bots';

function mergeMessages(existing: RoomMessage[], incoming: RoomMessage[]): RoomMessage[] {
  const map = new Map<string, RoomMessage>();
  for (const m of existing) map.set(m.id, m);
  for (const m of incoming) map.set(m.id, m);
  return [...map.values()].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );
}

function mergeActor(prev: ActorRef | undefined, next: ActorRef): ActorRef {
  if (!prev) return next;
  const merged: ActorRef = { id: next.id, kind: next.kind };
  const displayName = next.displayName ?? prev.displayName;
  const avatarUrl = next.avatarUrl ?? prev.avatarUrl;
  const description = next.description ?? prev.description;
  const capabilities =
    next.capabilities && next.capabilities.length > 0
      ? next.capabilities
      : prev.capabilities;
  const autoAct = next.autoAct ?? prev.autoAct;
  const model = next.model ?? prev.model;
  const runtime = next.runtime ?? prev.runtime;
  if (displayName !== undefined) merged.displayName = displayName;
  if (avatarUrl !== undefined) merged.avatarUrl = avatarUrl;
  if (description !== undefined) merged.description = description;
  if (capabilities !== undefined) merged.capabilities = capabilities;
  if (autoAct !== undefined) merged.autoAct = autoAct;
  if (model !== undefined) merged.model = model;
  if (runtime !== undefined) merged.runtime = runtime;
  return merged;
}

function mergeMembers(existing: ActorRef[], incoming: ActorRef[]): ActorRef[] {
  const map = new Map<string, ActorRef>();
  for (const m of existing) map.set(m.id, m);
  for (const m of incoming) map.set(m.id, mergeActor(map.get(m.id), m));
  return [...map.values()];
}

export function ChatShell() {
  const { user, logout, setUser } = useAuth();
  const theme = useTheme();
  const isNarrow = useMediaQuery(theme.breakpoints.down('md'));
  const [initialChrome] = useState(() => readSidebarChrome(browserStorage()));
  const [leftExpanded, setLeftExpanded] = useState(initialChrome.leftExpanded);
  const [rightExpanded, setRightExpanded] = useState(initialChrome.rightExpanded);
  const [sidebarsHidden, setSidebarsHidden] = useState(initialChrome.hidden);

  const persistLeft = useCallback((expanded: boolean) => {
    setLeftExpanded(expanded);
    writeSidebarExpanded(browserStorage(), LEFT_SIDEBAR_EXPANDED_KEY, expanded);
  }, []);
  const persistRight = useCallback((expanded: boolean) => {
    setRightExpanded(expanded);
    writeSidebarExpanded(browserStorage(), RIGHT_SIDEBAR_EXPANDED_KEY, expanded);
  }, []);
  const toggleSidebarsHidden = useCallback(() => {
    const next = cycleSidebarsHidden({
      hidden: sidebarsHidden,
      leftExpanded,
      rightExpanded,
    });
    setSidebarsHidden(next.hidden);
    setLeftExpanded(next.leftExpanded);
    setRightExpanded(next.rightExpanded);
    persistSidebarFocus(browserStorage(), next);
  }, [sidebarsHidden, leftExpanded, rightExpanded]);

  // Escape exits room fullscreen (sidebars hidden). Dialogs/menus/popovers
  // handle their own Escape first; the composer mention autocomplete stops
  // propagation when it closes, so neither also exits fullscreen.
  useEffect(() => {
    if (!sidebarsHidden) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const hasOpenOverlay = Boolean(
        document.querySelector(
          '.MuiModal-root:not([aria-hidden="true"]), [role="menu"], [role="listbox"]',
        ),
      );
      if (
        shouldExitSidebarFocusOnEscape({
          key: e.key,
          hidden: sidebarsHidden,
          defaultPrevented: e.defaultPrevented,
          hasOpenOverlay,
        })
      ) {
        toggleSidebarsHidden();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarsHidden, toggleSidebarsHidden]);

  const [rooms, setRooms] = useState<Room[]>([]);
  const [flows, setFlows] = useState<Flow[]>([]);
  const [section, setSection] = useState<Section>('rooms');
  const [selectedFlowId, setSelectedFlowId] = useState<string | null>(null);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [members, setMembers] = useState<ActorRef[]>([]);
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  /** Live wake acks for the open room. Not history. */
  const [wakeAcks, setWakeAcks] = useState<Record<string, ActorRef[]>>({});
  const [presence, setPresence] = useState<Record<string, PresenceStatus>>({});
  const [botStatus, setBotStatus] = useState<Record<string, BotRuntimeStatus>>({});
  const [liveEvents, setLiveEvents] = useState<EventNewPayload[]>([]);
  const [, setWsStatus] = useState<WsStatus>('idle');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<'sidebar' | 'chat' | 'flow' | 'bot'>('sidebar');
  const [membersOpen, setMembersOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [botDetail, setBotDetail] = useState<ActorRef | null>(null);
  /** Viewer's active bot in the current room, while continuity is open. */
  const [activeBot, setActiveBot] = useState<ActiveBotLabel | null>(null);
  const botPanel = useBotPanel(section === 'bots');

  const socketRef = useRef<RoomSocket | null>(null);
  const activeBotRef = useRef<ActiveBotLabel | null>(null);
  const membersRef = useRef<ActorRef[]>(members);
  const messagesRef = useRef<RoomMessage[]>(messages);
  activeBotRef.current = activeBot;
  membersRef.current = members;
  messagesRef.current = messages;
  const completedClearTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  /** Per-room in-flight thinking/status chrome — survives room switch in this session. */
  const roomRuntimeRef = useRef<Map<string, RoomRuntimeChrome>>(new Map());
  const liveEventsRef = useRef(liveEvents);
  const botStatusRef = useRef(botStatus);
  liveEventsRef.current = liveEvents;
  botStatusRef.current = botStatus;

  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) ?? null,
    [rooms, activeRoomId],
  );

  useEffect(() => {
    if (section !== 'flows') return;
    if (selectedFlowId && flows.some((flow) => flow.id === selectedFlowId)) return;
    setSelectedFlowId(flows[0]?.id ?? null);
  }, [section, flows, selectedFlowId]);

  // Keep the active room's chrome snapshot fresh while streaming.
  useEffect(() => {
    if (!activeRoomId) return;
    const active = liveEvents.filter((e) => isActiveKind(e.kind));
    if (active.length === 0 && Object.keys(botStatus).length === 0) {
      roomRuntimeRef.current.delete(activeRoomId);
      return;
    }
    roomRuntimeRef.current.set(activeRoomId, {
      liveEvents: active,
      botStatus: { ...botStatus },
    });
  }, [activeRoomId, liveEvents, botStatus]);

  const refreshRooms = useCallback(async () => {
    const { rooms: list } = await api.listRooms();
    const ordered = sortRooms(list);
    setRooms(ordered);
    return ordered;
  }, []);

  const refreshFlows = useCallback(async () => {
    const { flows: list } = await api.listFlows();
    setFlows(list);
    return list;
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        const list = await refreshRooms();
        if (!cancelled) {
          try {
            await refreshFlows();
          } catch {
            /* room list still works if flows fail to load */
          }
        }
        if (!cancelled && list.length && !activeRoomId) {
          const lastRoomId = user ? readLastRoomId(browserStorage(), user.id) : null;
          setActiveRoomId(pickStartupRoomId(list, lastRoomId));
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load rooms');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void boot();
    return () => {
      cancelled = true;
    };
  }, [refreshRooms, refreshFlows, user?.id]);

  useEffect(() => {
    if (!user?.id || !activeRoomId) return;
    writeLastRoomId(browserStorage(), user.id, activeRoomId);
  }, [user?.id, activeRoomId]);

  useEffect(() => {
    if (!activeRoomId) return;

    const roomId = activeRoomId;
    const cached = roomRuntimeRef.current.get(roomId);

    setMessages([]);
    setWakeAcks({});
    setMembers([]);
    setPresence({});
    // Rehydrate in-flight thinking/status immediately so the teal row does not vanish.
    setBotStatus(cached?.botStatus ?? {});
    setLiveEvents(cached?.liveEvents ?? []);
    setSettingsOpen(false);
    setError(null);

    let cancelled = false;

    async function openRoom(targetRoomId: string) {
      try {
        await api.joinRoom(targetRoomId);
        const detail = await api.getRoom(targetRoomId);
        if (cancelled) return;
        setRooms((prev) =>
          sortRooms(prev.map((r) => (r.id === targetRoomId ? { ...r, ...detail.room } : r))),
        );
        setMembers(detail.members);
        const history = await api.listMessages(targetRoomId, { limit: 50 });
        if (cancelled) return;
        // Server returns chronological (oldest → newest).
        setMessages(history.messages);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to open room');
      }
    }

    setActiveBot(null);
    activeBotRef.current = null;

    void openRoom(roomId);

    const socket = new RoomSocket();
    socketRef.current = socket;
    socket.setHandlers({
      onStatus: setWsStatus,
      onRoomJoined: (payload) => {
        if (payload.members) setMembers((prev) => mergeMembers(prev, payload.members!));
        if (payload.history?.length) {
          setMessages((prev) => mergeMessages(prev, payload.history!));
        }
        // Server snapshot is authoritative for in-flight Runtime Events.
        if (payload.activeEvents) {
          const applied = applyActiveEvents(payload.activeEvents);
          setLiveEvents(applied.liveEvents);
          setBotStatus(applied.botStatus);
          if (applied.liveEvents.length > 0) {
            roomRuntimeRef.current.set(roomId, applied);
          } else {
            roomRuntimeRef.current.delete(roomId);
          }
        }
        // Server's active bot for this human, while continuity is still open.
        if (payload.activeBot?.id) {
          const label: ActiveBotLabel = {
            id: payload.activeBot.id,
            displayName: payload.activeBot.displayName ?? payload.activeBot.id,
          };
          setActiveBot(label);
          activeBotRef.current = label;
        } else {
          setActiveBot(null);
          activeBotRef.current = null;
        }
        // Optimistic self-online; server also syncs peers via presence.changed on join.
        if (user) {
          setPresence((prev) => ({ ...prev, [user.id]: 'online' }));
        }
      },
      onMessageNew: (payload) => {
        setMessages((prev) => mergeMessages(prev, [payload.message]));
        setMembers((prev) => mergeMembers(prev, [payload.message.sender]));
        if (payload.message.sender.kind === 'bot') {
          const actorId = payload.message.sender.id;
          setLiveEvents((prev) => dropInProgressEvents(prev, actorId));
          setBotStatus((prev) => dropInProgressStatus(prev, actorId));
        }
        if (user) {
          const replyParent = payload.message.replyToMessageId
            ? messagesRef.current.find((m) => m.id === payload.message.replyToMessageId) ??
              null
            : null;
          const next = nextActiveBotLabel({
            prev: activeBotRef.current,
            message: payload.message,
            viewerId: user.id,
            members: membersRef.current,
            replyParent,
          });
          setActiveBot(next);
          activeBotRef.current = next;
        }
      },
      onMessageDeleted: (payload) => {
        forgetMessages(payload.messageIds);
      },
      onEventNew: (payload) => {
        if (payload.kind === 'wake') {
          const messageId = wakeTargetMessageId(payload);
          if (messageId) {
            setWakeAcks((prev) => {
              const list = prev[messageId] ?? [];
              if (list.some((actor) => actor.id === payload.actor.id)) return prev;
              return { ...prev, [messageId]: [...list, payload.actor] };
            });
          }
          setMembers((prev) => mergeMembers(prev, [payload.actor]));
          return;
        }
        setLiveEvents((prev) => mergeLiveBotEvents(prev, payload));
        setBotStatus((prev) => applyBotEvent(prev, payload));
        setMembers((prev) => mergeMembers(prev, [payload.actor]));

        if (payload.kind === 'completed' || payload.kind === 'failed') {
          const existing = completedClearTimers.current.get(payload.actor.id);
          if (existing) clearTimeout(existing);
          const timer = setTimeout(() => {
            setBotStatus((prev) => {
              const copy = { ...prev };
              const cur = copy[payload.actor.id];
              if (cur && (cur.kind === 'completed' || cur.kind === 'failed')) {
                delete copy[payload.actor.id];
              }
              return copy;
            });
            setLiveEvents((prev) =>
              prev.filter(
                (e) =>
                  !(
                    e.actor.id === payload.actor.id &&
                    (e.kind === 'completed' || e.kind === 'failed')
                  ),
              ),
            );
            completedClearTimers.current.delete(payload.actor.id);
          }, 4000);
          completedClearTimers.current.set(payload.actor.id, timer);
        }
      },
      onPresenceChanged: (payload) => {
        setPresence((prev) => ({ ...prev, [payload.actor.id]: payload.status }));
        setMembers((prev) => mergeMembers(prev, [payload.actor]));
      },
      onError: (message) => setError(message),
    });
    socket.connect(roomId);

    return () => {
      cancelled = true;
      // Persist active chrome before tearing down the socket for this room.
      const active = liveEventsRef.current.filter((e) => isActiveKind(e.kind));
      if (active.length > 0) {
        roomRuntimeRef.current.set(roomId, {
          liveEvents: active,
          botStatus: { ...botStatusRef.current },
        });
      } else {
        roomRuntimeRef.current.delete(roomId);
      }
      socket.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
      for (const t of completedClearTimers.current.values()) clearTimeout(t);
      completedClearTimers.current.clear();
    };
  }, [activeRoomId, user]);

  async function handleCreateRoom(name: string, visibility: RoomVisibility) {
    const { room } = await api.createRoom(name, { visibility });
    await refreshRooms();
    setActiveRoomId(room.id);
    if (isNarrow) setMobilePane('chat');
  }

  async function handleUpdateRoom(
    roomId: string,
    input: {
      name?: string;
      visibility?: RoomVisibility;
      autoActPolicy?: RoomAutoActPolicy;
      flowId?: string | null;
    },
  ) {
    try {
      const { room } = await api.updateRoom(roomId, input);
      setRooms((prev) => sortRooms(prev.map((r) => (r.id === roomId ? room : r))));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update room');
      throw err;
    }
  }

  function forgetMessages(ids: string[]) {
    if (!ids.length) return;
    const drop = new Set(ids);
    setMessages((prev) => {
      const next = prev.filter((message) => !drop.has(message.id));
      return next.length === prev.length ? prev : next;
    });
    setWakeAcks((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of ids) {
        if (id in next) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }

  async function handleDeleteMessage(messageId: string, scope: 'one' | 'earlier') {
    if (!activeRoomId) return;
    try {
      const result =
        scope === 'one'
          ? await api.deleteMessage(activeRoomId, messageId)
          : await api.deleteMessageAndEarlier(activeRoomId, messageId);
      forgetMessages(result.messageIds);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete message');
      throw err;
    }
  }

  async function handleClearFollowUp() {
    if (!activeRoomId) return;
    const prev = activeBotRef.current;
    setActiveBot(null);
    activeBotRef.current = null;
    try {
      await api.clearActiveBot(activeRoomId);
    } catch (err) {
      // Server still has continuity — restore the chip so it stays honest.
      setActiveBot(prev);
      activeBotRef.current = prev;
      setError(err instanceof Error ? err.message : 'Failed to clear follow-up');
    }
  }

  async function handleClearRoomHistory(roomId: string) {
    try {
      await api.clearRoomMessages(roomId);
      if (activeRoomId === roomId) {
        setMessages([]);
        // Keep in-flight thinking/status — history clear is durable messages only.
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear history');
      throw err;
    }
  }

  async function handleDeleteRoom(roomId: string) {
    try {
      await api.deleteRoom(roomId);
      roomRuntimeRef.current.delete(roomId);
      setSettingsOpen(false);
      const list = await refreshRooms();
      if (activeRoomId === roomId) {
        setActiveRoomId(pickStartupRoomId(list, null));
        setMembers([]);
        setMessages([]);
        setPresence({});
        setBotStatus({});
        setLiveEvents([]);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete room');
      throw err;
    }
  }

  async function handleJoinById(roomId: string) {
    try {
      await api.joinRoom(roomId);
      await refreshRooms();
      setActiveRoomId(roomId);
      setError(null);
      if (isNarrow) setMobilePane('chat');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to join room');
      throw err;
    }
  }

  async function handleUploadAttachment(file: File) {
    if (!activeRoomId) throw new Error('No room selected');
    const { attachment } = await api.uploadAttachment(activeRoomId, file);
    return attachment;
  }

  async function handleSend(input: {
    text: string;
    mentions: MessageMention[];
    attachmentIds: string[];
  }) {
    if (!activeRoomId) return;
    // Prefer HTTP so history is durable even if WS hiccups; WS still delivers realtime.
    // clientMessageId makes retries idempotent if the UI retries after a timeout.
    const clientMessageId = randomUuid();
    try {
      const { message } = await api.sendMessage(activeRoomId, {
        text: input.text,
        ...(input.mentions.length ? { mentions: input.mentions } : {}),
        ...(input.attachmentIds.length ? { attachmentIds: input.attachmentIds } : {}),
        clientMessageId,
      });
      setMessages((prev) => mergeMessages(prev, [message]));
      if (user) {
        const replyParent = message.replyToMessageId
          ? messagesRef.current.find((m) => m.id === message.replyToMessageId) ?? null
          : null;
        const next = nextActiveBotLabel({
          prev: activeBotRef.current,
          message,
          viewerId: user.id,
          members: membersRef.current,
          replyParent,
        });
        setActiveBot(next);
        activeBotRef.current = next;
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message');
      throw err;
    }
  }

  function selectRoom(roomId: string) {
    setSection('rooms');
    setActiveRoomId(roomId);
    if (isNarrow) setMobilePane('chat');
  }

  async function handleRemoveMember(member: ActorRef) {
    if (!activeRoomId) return;
    try {
      const res = await api.removeRoomMember(activeRoomId, member.id);
      setMembers(res.members);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove member');
    }
  }

  if (loading) {
    return (
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          width: '100%',
          height: '100%',
          display: 'grid',
          placeItems: 'center',
        }}
      >
        <CircularProgress size={28} />
      </Box>
    );
  }

  const renderSidebar = (singleSection?: Section, onCollapse?: () => void) => (
    <Box
      data-sidebar="rooms"
      data-expanded="true"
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
      <Box
        sx={{
          px: 2,
          pt: 2,
          pb: 1.5,
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
        }}
      >
        <Typography
          variant="h5"
          sx={{ color: ink.sidebarBright, letterSpacing: '-0.03em', fontSize: '1.35rem' }}
        >
          Chatao
        </Typography>
        {onCollapse ? (
          <Tooltip title="Collapse sidebar">
            <IconButton
              size="small"
              aria-label="Collapse sidebar"
              aria-expanded
              onClick={onCollapse}
              sx={{ color: ink.accent }}
            >
              <SidebarChevron direction="left" />
            </IconButton>
          </Tooltip>
        ) : null}
      </Box>
      {!singleSection || singleSection === 'rooms' ? (
      <RoomList
        rooms={rooms}
        flows={flows}
        activeRoomId={activeRoomId}
        onSelect={selectRoom}
        onCreate={handleCreateRoom}
        onJoinById={handleJoinById}
        expanded={!singleSection ? section === 'rooms' : true}
        onExpand={() => setSection('rooms')}
        viewerId={user?.id}
        viewerRole={user?.role === 'admin' ? 'admin' : 'user'}
      />
      ) : null}
      {!singleSection || singleSection === 'flows' ? (
      <FlowList
        flows={flows}
        selectedId={selectedFlowId}
        onSelect={(id) => {
          setSelectedFlowId(id);
          if (isNarrow) setMobilePane('flow');
        }}
        onChanged={async () => {
          await refreshFlows();
          await refreshRooms();
        }}
        expanded={!singleSection ? section === 'flows' : true}
        onExpand={() => {
          setSection('flows');
          void refreshFlows().catch(() => undefined);
        }}
      />
      ) : null}
      {!singleSection || singleSection === 'bots' ? (
      <BotList
        state={botPanel}
        expanded={!singleSection ? section === 'bots' : true}
        onExpand={() => setSection('bots')}
        onSelect={() => {
          if (isNarrow) setMobilePane('bot');
        }}
      />
      ) : null}
      <Box sx={{ px: 2, py: 1.5, flexShrink: 0, mt: 'auto', borderTop: '1px solid rgba(255,255,255,0.12)' }}>
        <Button
          size="small"
          onClick={() => setProfileOpen(true)}
          sx={{
            color: ink.sidebarBright,
            px: 0,
            minWidth: 0,
            justifyContent: 'flex-start',
            textTransform: 'none',
            fontWeight: 500,
            '&:hover': { color: ink.accent, bgcolor: 'transparent' },
          }}
        >
          {user?.displayName ?? user?.username ?? ''}
        </Button>
      </Box>
    </Box>
  );

  const railsHidden = !isNarrow && sidebarsHidden;
  const sidebarFocusLabel = sidebarsHidden ? 'Show sidebars' : 'Hide sidebars';
  const sidebarFocusButton = !isNarrow ? (
    <Tooltip title={sidebarFocusLabel}>
      <IconButton
        size="small"
        aria-label={sidebarFocusLabel}
        aria-pressed={sidebarsHidden}
        data-sidebar-focus={sidebarsHidden ? 'show' : 'hide'}
        onClick={toggleSidebarsHidden}
        sx={{ color: iconTone.paper }}
      >
        <SidebarFocusIcon hidden={sidebarsHidden} />
      </IconButton>
    </Tooltip>
  ) : null;

  const chatPane = activeRoom ? (
    <Box
      sx={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        minHeight: 0,
        overflow: 'hidden',
      }}
    >
      {error ? (
        <Alert severity="warning" onClose={() => setError(null)} sx={{ borderRadius: 0 }}>
          {error}
        </Alert>
      ) : null}
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
        <MessageTimeline
          roomName={activeRoom.name}
          roomId={activeRoom.id}
          messages={messages}
          liveEvents={liveEvents}
          wakeAcks={wakeAcks}
          onDeleteMessage={handleDeleteMessage}
          onOpenSettings={() => {
            setSettingsOpen(true);
            void refreshFlows().catch(() => undefined);
          }}
          onOpenMembers={isNarrow ? () => setMembersOpen(true) : undefined}
          onClearHistory={
            user && (activeRoom.created_by === user.id || user.role === 'admin')
              ? () => handleClearRoomHistory(activeRoom.id)
              : undefined
          }
          sidebarFocus={sidebarFocusButton}
        />
      </Box>
      <Composer
        members={members}
        disabled={!activeRoomId}
        onSend={handleSend}
        onUploadAttachment={handleUploadAttachment}
        followUpName={activeBot?.displayName ?? null}
        onClearFollowUp={() => void handleClearFollowUp()}
      />
    </Box>
  ) : (
    <Box
      sx={{
        height: '100%',
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {sidebarFocusButton ? (
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', px: 2.5, py: 1.25, flexShrink: 0 }}>
          {sidebarFocusButton}
        </Box>
      ) : null}
      <Box sx={{ flex: 1, display: 'grid', placeItems: 'center', p: 3 }}>
        <Typography color="text.secondary">Select or create a room to start chatting.</Typography>
      </Box>
    </Box>
  );

  const flowsPane = user ? (
    <FlowsPage
      flows={flows}
      selectedId={selectedFlowId}
      onSelect={setSelectedFlowId}
      onChanged={async () => {
        await refreshFlows();
        await refreshRooms();
      }}
      viewerId={user.id}
      viewerIsAdmin={user.role === 'admin'}
    />
  ) : null;

  const botsPane = (
    <BotPanel state={botPanel} activeRoomId={activeRoomId} viewerId={user?.id} />
  );

  const memberPane = (
    <MemberList
      members={members}
      presence={presence}
      botStatus={botStatus}
      roomReady={Boolean(activeRoomId)}
      viewerId={user?.id}
      canManage={Boolean(
        user && activeRoom && (activeRoom.created_by === user.id || user.role === 'admin'),
      )}
      onInviteBot={() => setInviteOpen(true)}
      onOpenBot={(bot) => setBotDetail(bot)}
      onRemoveMember={(member) => void handleRemoveMember(member)}
      collapsed={!isNarrow && !rightExpanded}
      onToggleCollapsed={isNarrow ? undefined : () => persistRight(!rightExpanded)}
    />
  );

  const overlays = (
    <>
      <BotDetailDialog
        open={Boolean(botDetail)}
        bot={botDetail}
        viewerId={user?.id}
        onClose={() => setBotDetail(null)}
        onSaved={(updated) => {
          // Presence broadcast also carries this, but replace (not
          // merge) here so a cleared model/duty does not linger.
          setBotDetail(updated);
          setMembers((prev) =>
            prev.map((m) =>
              m.id === updated.id
                ? {
                    id: updated.id,
                    kind: 'bot' as const,
                    displayName: updated.displayName,
                    avatarUrl: updated.avatarUrl,
                    description: updated.description,
                    capabilities: updated.capabilities,
                    autoAct: updated.autoAct,
                    model: updated.model,
                    runtime: updated.runtime,
                  }
                : m,
            ),
          );
        }}
      />
      {activeRoomId && activeRoom ? (
        <InviteBotDialog
          open={inviteOpen}
          roomId={activeRoomId}
          roomName={activeRoom.name}
          members={members}
          onClose={() => setInviteOpen(false)}
          onInvited={(next) => {
            setMembers(next);
          }}
        />
      ) : null}
      {activeRoom ? (
        <RoomSettingsDialog
          open={settingsOpen}
          room={activeRoom}
          flows={flows.map((flow) => ({ id: flow.id, name: flow.name }))}
          canEdit={Boolean(user && activeRoom.created_by === user.id)}
          onClose={() => setSettingsOpen(false)}
          onSave={(input) => handleUpdateRoom(activeRoom.id, input)}
          onDelete={() => handleDeleteRoom(activeRoom.id)}
        />
      ) : null}
      {user ? (
        <UserProfileDialog
          open={profileOpen}
          user={user}
          onClose={() => setProfileOpen(false)}
          onUpdated={(next) => setUser(next)}
          onLogout={() => void logout()}
        />
      ) : null}
    </>
  );

  if (isNarrow) {
    const tabs = [
      ['rooms', 'Rooms'],
      ['flows', 'Flows'],
      ['bots', 'Bots'],
      ['chat', 'Chat'],
    ] as const;
    const activeTab =
      mobilePane === 'sidebar'
        ? section
        : mobilePane === 'flow'
          ? 'flows'
          : mobilePane === 'bot'
            ? 'bots'
            : 'chat';
    return (
      <>
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            bgcolor: 'background.paper',
          }}
        >
          <Box
            sx={{
              display: 'flex',
              flexShrink: 0,
              borderBottom: '1px solid',
              borderColor: 'divider',
              bgcolor: 'background.paper',
            }}
          >
            {tabs.map(([id, label]) => (
              <Box
                key={id}
                component="button"
                onClick={() => {
                  if (id === 'rooms' || id === 'flows' || id === 'bots') {
                    setSection(id);
                    setMobilePane('sidebar');
                    if (id === 'flows') void refreshFlows().catch(() => undefined);
                  } else {
                    setMobilePane('chat');
                  }
                }}
                sx={{
                  flex: 1,
                  py: 1.25,
                  border: 0,
                  bgcolor: activeTab === id ? 'var(--chatao-stream-bg)' : 'transparent',
                  color: activeTab === id ? 'primary.main' : 'text.secondary',
                  fontWeight: 600,
                  fontFamily: 'inherit',
                  cursor: 'pointer',
                }}
              >
                {label}
              </Box>
            ))}
          </Box>
          <Box sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
            {mobilePane === 'sidebar' ? renderSidebar(section) : null}
            {mobilePane === 'chat' ? chatPane : null}
            {mobilePane === 'flow' ? flowsPane : null}
            {mobilePane === 'bot' ? botsPane : null}
          </Box>
        </Box>
        <Drawer
          anchor="right"
          open={membersOpen}
          onClose={() => setMembersOpen(false)}
          slotProps={{
            paper: { sx: { width: 'min(320px, 88vw)', display: 'flex', flexDirection: 'column' } },
          }}
        >
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', px: 1, pt: 1 }}>
            <Button size="small" onClick={() => setMembersOpen(false)}>
              Close
            </Button>
          </Box>
          <Box sx={{ flex: 1, minHeight: 0 }}>{memberPane}</Box>
        </Drawer>
        {overlays}
      </>
    );
  }

  return (
    <>
      <Box
        data-sidebars-hidden={railsHidden ? 'true' : 'false'}
        sx={{
          flex: 1,
          minHeight: 0,
          width: '100%',
          height: '100%',
          display: 'grid',
          gridTemplateColumns: railsHidden
            ? 'minmax(0, 1fr)'
            : section === 'rooms'
              ? `${sidebarColumnWidth(leftExpanded)}px minmax(0, 1fr) ${sidebarColumnWidth(rightExpanded)}px`
              : `${sidebarColumnWidth(leftExpanded)}px minmax(0, 1fr)`,
          gridTemplateRows: 'minmax(0, 1fr)',
          overflow: 'hidden',
          bgcolor: 'background.paper',
          '& > *': { minHeight: 0, minWidth: 0, overflow: 'hidden' },
        }}
      >
        {railsHidden ? null : leftExpanded ? (
          renderSidebar(undefined, () => persistLeft(false))
        ) : (
          <SidebarRail
            rooms={rooms}
            flows={flows}
            activeRoomId={activeRoomId}
            section={section}
            viewerId={user?.id}
            viewerRole={user?.role === 'admin' ? 'admin' : 'user'}
            userLabel={user?.displayName ?? user?.username ?? ''}
            userAvatarUrl={user?.avatarUrl}
            onExpand={() => persistLeft(true)}
            onSelectRoom={selectRoom}
            onOpenFlows={() => {
              setSection('flows');
              void refreshFlows().catch(() => undefined);
            }}
            onOpenBots={() => setSection('bots')}
            onOpenProfile={() => setProfileOpen(true)}
          />
        )}
        {section === 'flows' ? flowsPane : section === 'bots' ? botsPane : chatPane}
        {!railsHidden && section === 'rooms' ? memberPane : null}
      </Box>
      {overlays}
    </>
  );
}
