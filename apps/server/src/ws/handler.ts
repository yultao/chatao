import {
  MessageTypes,
  PROTOCOL_VERSION,
  ProtocolLimits,
  messageIdempotencyKey,
  type ActorAutoAct,
  type ActorRef,
  type BotConnectPayload,
  type BotRegisterPayload,
  type EventPublishPayload,
  type MessageSendPayload,
  type PresenceUpdatePayload,
  type ProtocolMessage,
  type RoomJoinPayload,
  type RoomLeavePayload,
} from '@chatao/protocol';
import type { WebSocket } from 'ws';
import { getActiveInterlocutor } from '../repos/active-interlocutor.js';
import { prepareDurableMessage } from './prepare-message.js';
import {
  authenticateBotToken,
  botCapabilities,
  botToActor,
  getBotById,
  updateBotProfile,
} from '../repos/bots.js';
import {
  AttachmentValidationError,
  parseAttachmentIds,
} from '../repos/attachments.js';
import {
  IdempotencyConflictError,
  ReplyAlreadySentError,
  insertMessage,
  listRoomMessages,
} from '../repos/messages.js';
import {
  addRoomMember,
  canJoinRoom,
  getRoomById,
  isRoomMember,
  listRoomsForActor,
  membersToActors,
  removeRoomMember,
} from '../repos/rooms.js';
import { newId, nowIso } from '../util/ids.js';
import { collaboration } from './collaboration.js';
import { errorEnvelope, makeEnvelope, parseEnvelope } from './envelopes.js';
import { hub, type ConnectionState } from './hub.js';
import { finalizeMessageNewPayload } from './message-new-payload.js';
import { publishFlowSystemMessage } from './system-message.js';

type PendingBotSocket = {
  socket: WebSocket;
  /** Set once bot.connect succeeds and hub connection is created. */
  connectionId?: string;
};

/**
 * Wire a raw socket that is not yet authenticated as a bot.
 * Human sockets are attached to the hub before this is called.
 */
export function wireBotPendingSocket(socket: WebSocket): void {
  const pending: PendingBotSocket = { socket };

  socket.on('message', (data) => {
    const raw = typeof data === 'string' ? data : data.toString('utf8');
    const envelope = parseEnvelope(raw);
    if (!envelope) {
      socket.send(
        JSON.stringify(
          errorEnvelope('invalid_payload', 'Frame must be a JSON Envelope'),
        ),
      );
      return;
    }

    if (pending.connectionId) {
      const state = hub.get(pending.connectionId);
      if (state) {
        void handleAuthenticatedMessage(state, envelope);
      }
      return;
    }

    void handleUnauthenticatedBotFrame(pending, envelope);
  });
}

export function wireHumanSocket(state: ConnectionState): void {
  state.socket.on('message', (data) => {
    const raw = typeof data === 'string' ? data : data.toString('utf8');
    const envelope = parseEnvelope(raw);
    if (!envelope) {
      hub.sendError(state.id, 'invalid_payload', 'Frame must be a JSON Envelope');
      return;
    }
    void handleAuthenticatedMessage(state, envelope);
  });
}

async function handleUnauthenticatedBotFrame(
  pending: PendingBotSocket,
  envelope: ProtocolMessage,
): Promise<void> {
  if (envelope.type === MessageTypes.Heartbeat) {
    pending.socket.send(
      JSON.stringify(makeEnvelope(MessageTypes.Heartbeat, envelope.payload ?? {})),
    );
    return;
  }

  if (envelope.type !== MessageTypes.BotConnect) {
    pending.socket.send(
      JSON.stringify(
        errorEnvelope('unauthorized', 'First protocol message must be bot.connect', {
          failedMessageId: envelope.id,
        }),
      ),
    );
    return;
  }

  const payload = envelope.payload as BotConnectPayload;
  if (!payload?.token || typeof payload.token !== 'string') {
    pending.socket.send(
      JSON.stringify(
        errorEnvelope('invalid_payload', 'bot.connect requires token', {
          failedMessageId: envelope.id,
        }),
      ),
    );
    return;
  }

  if (payload.protocolVersion && payload.protocolVersion !== PROTOCOL_VERSION) {
    pending.socket.send(
      JSON.stringify(
        errorEnvelope(
          'unsupported_protocol',
          `Server supports protocol ${PROTOCOL_VERSION}`,
          { failedMessageId: envelope.id },
        ),
      ),
    );
    return;
  }

  const bot = authenticateBotToken(payload.token);
  if (!bot) {
    pending.socket.send(
      JSON.stringify(
        errorEnvelope('unauthorized', 'Invalid bot token', {
          failedMessageId: envelope.id,
        }),
      ),
    );
    return;
  }

  if (payload.botId && payload.botId !== bot.id) {
    pending.socket.send(
      JSON.stringify(
        errorEnvelope('forbidden', 'Claimed botId does not match token', {
          failedMessageId: envelope.id,
        }),
      ),
    );
    return;
  }

  const sessionId = newId('sess');
  const resumed = Boolean(payload.resumeSessionId);
  const actor = botToActor(bot);
  const state = hub.attach(pending.socket, 'bot', actor, sessionId);
  pending.connectionId = state.id;

  // Soft reconnect: resumeSessionId is acknowledged but room membership is NOT restored.
  // Bots must re-room.join after reconnect.
  pending.socket.send(
    JSON.stringify(
      makeEnvelope(MessageTypes.BotConnected, {
        botId: bot.id,
        sessionId,
        protocolVersion: PROTOCOL_VERSION,
        serverTime: nowIso(),
        resumed,
      }),
    ),
  );
}

async function handleAuthenticatedMessage(
  state: ConnectionState,
  envelope: ProtocolMessage,
): Promise<void> {
  hub.touch(state.id);

  switch (envelope.type) {
    case MessageTypes.Heartbeat:
      hub.send(
        state.id,
        makeEnvelope(MessageTypes.Heartbeat, envelope.payload ?? {}),
      );
      return;

    case MessageTypes.BotConnect:
      hub.sendError(state.id, 'invalid_payload', 'Already connected', {
        failedMessageId: envelope.id,
      });
      return;

    case MessageTypes.BotRegister:
      if (state.kind !== 'bot') {
        hub.sendError(state.id, 'forbidden', 'Only bots can bot.register', {
          failedMessageId: envelope.id,
        });
        return;
      }
      handleBotRegister(state, envelope);
      return;

    case MessageTypes.RoomJoin:
      handleRoomJoin(state, envelope);
      return;

    case MessageTypes.RoomLeave:
      handleRoomLeave(state, envelope);
      return;

    case MessageTypes.MessageSend:
      handleMessageSend(state, envelope);
      return;

    case MessageTypes.EventPublish:
      handleEventPublish(state, envelope);
      return;

    case MessageTypes.PresenceUpdate:
      handlePresenceUpdate(state, envelope);
      return;

    default:
      hub.sendError(state.id, 'invalid_payload', `Unsupported client type: ${envelope.type}`, {
        failedMessageId: envelope.id,
      });
  }
}

function handleBotRegister(state: ConnectionState, envelope: ProtocolMessage): void {
  const payload = (envelope.payload ?? {}) as BotRegisterPayload;

  // Bot information is managed in the database once the bot exists there
  // (seed, client rename/edit). Register writes only runtime identity;
  // a name/avatar/profile reported by the process is ignored so it cannot
  // clobber the server record. The bot row always exists here: connect
  // authenticated by token. New bots are created via the HTTP API / seed.
  const updated = updateBotProfile(state.actor.id, {
    ...(payload.runtime !== undefined ? { runtime: payload.runtime } : {}),
  });

  const actor = botToActor(updated);
  state.actor = actor;
  const registeredPayload: {
    bot: ActorRef & { kind: 'bot' };
    description?: string;
    capabilities?: string[];
    autoAct?: ActorAutoAct;
    runtime?: NonNullable<ActorRef['runtime']>;
  } = {
    bot: actor,
  };
  if (updated.description) registeredPayload.description = updated.description;
  const caps = botCapabilities(updated);
  if (caps.length) registeredPayload.capabilities = caps;
  if (actor.autoAct) registeredPayload.autoAct = actor.autoAct;
  if (actor.runtime) registeredPayload.runtime = actor.runtime;

  hub.send(
    state.id,
    makeEnvelope(MessageTypes.BotRegistered, registeredPayload),
  );

  // Discovery refresh: fan presence.changed with updated ActorRef into rooms
  // this bot already belongs to so peers rebuild their local roster.
  for (const room of listRoomsForActor(state.actor.id)) {
    hub.broadcastPresence(room.id, actor, 'online');
  }
}

function handleRoomJoin(state: ConnectionState, envelope: ProtocolMessage): void {
  const payload = envelope.payload as RoomJoinPayload;
  const roomId = payload?.roomId ?? envelope.roomId;
  if (!roomId || typeof roomId !== 'string') {
    hub.sendError(state.id, 'invalid_payload', 'room.join requires roomId', {
      failedMessageId: envelope.id,
    });
    return;
  }

  const room = getRoomById(roomId);
  if (!room) {
    hub.sendError(state.id, 'not_found', `Room not found: ${roomId}`, {
      failedMessageId: envelope.id,
      roomId,
    });
    return;
  }

  // Public rooms: create-on-join. Private: membership required (ACL stub).
  if (!canJoinRoom(room, state.actor.id)) {
    hub.sendError(state.id, 'forbidden', 'Private room — membership required', {
      failedMessageId: envelope.id,
      roomId,
    });
    return;
  }

  addRoomMember({
    roomId,
    actorId: state.actor.id,
    actorKind: state.kind,
    ...(state.actor.displayName ? { displayName: state.actor.displayName } : {}),
  });

  const historyLimit = Math.min(
    payload.historyLimit ?? ProtocolLimits.defaultHistoryLimit,
    200,
  );
  activateRoomSubscription(state, room, historyLimit);
}

/**
 * Subscribe this socket and announce online. Same effects as a completed
 * `room.join` after ACL and durable membership are already satisfied.
 */
function activateRoomSubscription(
  state: ConnectionState,
  room: NonNullable<ReturnType<typeof getRoomById>>,
  historyLimit: number = ProtocolLimits.defaultHistoryLimit,
): void {
  const roomId = room.id;
  hub.subscribe(state.id, roomId);

  const history = listRoomMessages(roomId, Math.min(historyLimit, 200));
  const members = membersToActors(roomId);
  const activeEvents = hub.listActiveEvents(roomId);

  /** Human's current active bot, if continuity is still open. */
  let activeBot: { id: string; displayName?: string } | undefined;
  if (state.kind === 'user') {
    const row = getActiveInterlocutor(roomId, state.actor.id);
    if (row?.bot_id) {
      const bot = getBotById(row.bot_id);
      if (bot) {
        activeBot = { id: bot.id, displayName: bot.name };
      }
    }
  }

  hub.send(
    state.id,
    makeEnvelope(
      MessageTypes.RoomJoined,
      {
        roomId,
        members,
        history,
        // Always include (may be []) so clients clear stale chrome after finish-while-away.
        activeEvents,
        ...(activeBot ? { activeBot } : {}),
        autoActPolicy: room.autoActPolicy,
      },
      { roomId, senderId: state.actor.id },
    ),
  );

  // Late joiners never saw earlier presence.changed (bots already subscribed).
  // Sync live online snapshot to this socket, then announce ourselves to peers.
  hub.syncPresence(state.id, roomId);
  hub.broadcastPresence(roomId, state.actor, 'online');
}

/**
 * Drop one actor's live subscription after their durable membership is removed.
 * Does not touch the caller's socket. Sends room.left only to the removed actor.
 */
export function detachActorFromRoom(actorId: string, roomId: string): void {
  for (const state of hub.connectionsForActor(actorId)) {
    if (!state.rooms.has(roomId)) continue;
    hub.unsubscribe(state.id, roomId);
    hub.send(
      state.id,
      makeEnvelope(
        MessageTypes.RoomLeft,
        { roomId, reason: 'removed' },
        { roomId, senderId: actorId },
      ),
    );
  }
  hub.clearActiveEventsForActor(roomId, actorId);
}

/**
 * Invite path: a bot that is already connected only `room.join`s memberships
 * it knew at connect (seeded rooms). A room created later never gets a live
 * subscription, so peers keep the bot offline. Subscribe each open socket now,
 * the same way connect-time auto-join does. An already-subscribed socket only
 * re-announces online — a second `room.joined` would replay history.
 */
export function joinConnectedActorToRoom(actorId: string, roomId: string): void {
  const room = getRoomById(roomId);
  if (!room) return;
  for (const state of hub.connectionsForActor(actorId)) {
    if (!canJoinRoom(room, state.actor.id)) continue;
    if (state.rooms.has(roomId)) {
      hub.broadcastPresence(roomId, state.actor, 'online');
      continue;
    }
    activateRoomSubscription(state, room);
  }
}

function handleRoomLeave(state: ConnectionState, envelope: ProtocolMessage): void {
  const payload = envelope.payload as RoomLeavePayload;
  const roomId = payload?.roomId ?? envelope.roomId;
  if (!roomId) {
    hub.sendError(state.id, 'invalid_payload', 'room.leave requires roomId', {
      failedMessageId: envelope.id,
    });
    return;
  }

  hub.unsubscribe(state.id, roomId);
  // Keep durable membership; leave only unsubscribes the socket for Phase 1
  // unless explicitly removing — protocol leave = unsubscribe + ack.
  // For MVP we also remove durable membership so member lists stay accurate.
  removeRoomMember(roomId, state.actor.id);

  hub.send(
    state.id,
    makeEnvelope(
      MessageTypes.RoomLeft,
      {
        roomId,
        ...(payload?.reason ? { reason: payload.reason } : {}),
      },
      { roomId, senderId: state.actor.id },
    ),
  );
  hub.broadcastPresence(roomId, state.actor, 'offline');
}

function handleMessageSend(state: ConnectionState, envelope: ProtocolMessage): void {
  const payload = envelope.payload as MessageSendPayload;
  const roomId = payload?.roomId ?? envelope.roomId;
  const attachmentIds = parseAttachmentIds(payload?.attachmentIds);
  if (attachmentIds === null) {
    hub.sendError(state.id, 'invalid_payload', 'attachmentIds must be an array of strings', {
      failedMessageId: envelope.id,
      ...(roomId ? { roomId } : {}),
    });
    return;
  }
  // Empty text is allowed when the message carries attachments.
  if (!roomId || typeof payload?.text !== 'string' || (!payload.text && !attachmentIds?.length)) {
    hub.sendError(state.id, 'invalid_payload', 'message.send requires roomId and text', {
      failedMessageId: envelope.id,
    });
    return;
  }

  if (!getRoomById(roomId)) {
    hub.sendError(state.id, 'not_found', `Room not found: ${roomId}`, {
      failedMessageId: envelope.id,
      roomId,
    });
    return;
  }

  // Durable membership required — room.join creates it; send must not invent it.
  if (!isRoomMember(roomId, state.actor.id)) {
    hub.sendError(state.id, 'forbidden', 'Join the room before sending messages', {
      failedMessageId: envelope.id,
      roomId,
    });
    return;
  }

  // Live subscription required so the sender receives message.new ACK fan-out.
  if (!state.rooms.has(roomId)) {
    hub.sendError(state.id, 'forbidden', 'Subscribe with room.join before sending messages', {
      failedMessageId: envelope.id,
      roomId,
    });
    return;
  }

  const idempotencyKey = messageIdempotencyKey({
    envelopeId: envelope.id,
    ...(payload.clientMessageId ? { clientMessageId: payload.clientMessageId } : {}),
  });

  // Prefer client correlation; fall back to envelope id so chains stay linkable.
  const correlationId = envelope.correlationId ?? envelope.id;

  // Model mentions stand unless this room's flow replaces them.
  // A bot's bare @Name is not a wake. A human's bare @Name is resolved
  // against this room's roster in prepareDurableMessage.
  const prepared = prepareDurableMessage({
    roomId,
    sender: state.actor,
    text: payload.text,
    ...(payload.mentions ? { mentions: payload.mentions } : {}),
  });
  const mentions = prepared.mentions;

  // Soft warning before persist when this bot hop would leave @bots unable to auto-act.
  if (state.kind === 'bot') {
    const check = collaboration.wouldExceedChainForMentions({
      correlationId,
      sender: state.actor,
      ...(mentions.length ? { mentions } : {}),
    });
    if (check.exceed) {
      hub.sendError(
        state.id,
        'collaboration_chain_limit',
        'Collaboration chain depth would prevent mentioned bots from auto-acting',
        {
          failedMessageId: envelope.id,
          roomId,
          details: {
            collaborationDepth: check.depth,
            maxCollaborationChainDepth: ProtocolLimits.maxCollaborationChainDepth,
          },
        },
      );
      // Still accept the public message — chat history stays public; auto-act stops.
    }
  }

  try {
    const message = insertMessage({
      roomId,
      sender: state.actor,
      text: prepared.text,
      ...(mentions.length ? { mentions } : {}),
      ...(attachmentIds?.length ? { attachmentIds } : {}),
      ...(payload.replyToMessageId ? { replyToMessageId: payload.replyToMessageId } : {}),
      correlationId,
      clientMessageId: idempotencyKey,
    });

    const collaborationDepth = collaboration.recordAccepted({
      correlationId: message.correlationId ?? correlationId,
      sender: state.actor,
    });

    const newPayload = finalizeMessageNewPayload(message, collaborationDepth);
    const out = makeEnvelope(MessageTypes.MessageNew, newPayload, {
      roomId,
      senderId: state.actor.id,
      correlationId: message.correlationId ?? correlationId,
    });
    // The reply is in history — drop the temporary in-progress card.
    if (state.kind === 'bot') {
      hub.clearActiveEventsForActor(roomId, state.actor.id);
    }
    hub.broadcastToRoomIncludingSender(roomId, out);
    // A completed Joiner speaks after the worker reply that completed it.
    if (prepared.systemMessage) {
      publishFlowSystemMessage({
        roomId,
        systemMessage: prepared.systemMessage,
        correlationId: message.correlationId ?? correlationId,
        collaborationDepth,
      });
    }
  } catch (err) {
    if (err instanceof IdempotencyConflictError) {
      // Replay original message.new (silent idempotent success). Do NOT bump depth.
      const replayCorrelation =
        err.existing.correlationId ?? envelope.correlationId ?? err.existing.id;
      const replayDepth = collaboration.getDepth(replayCorrelation) ?? 0;
      // Do not re-update interlocutor on idempotent replay.
      const replayRoom = getRoomById(roomId);
      const replayPayload = {
        message: err.existing,
        collaborationDepth: replayDepth,
        ...(replayRoom ? { roomAutoActPolicy: replayRoom.autoActPolicy } : {}),
      };
      const out = makeEnvelope(MessageTypes.MessageNew, replayPayload, {
        roomId,
        senderId: err.existing.sender.id,
        correlationId: replayCorrelation,
      });
      hub.send(state.id, out);
      return;
    }
    if (err instanceof ReplyAlreadySentError) {
      hub.sendError(state.id, 'reply_already_sent', 'This bot already replied to that message', {
        failedMessageId: envelope.id,
        roomId,
      });
      return;
    }
    if (err instanceof AttachmentValidationError) {
      hub.sendError(state.id, 'invalid_payload', err.message, {
        failedMessageId: envelope.id,
        roomId,
      });
      return;
    }
    console.error('message.send failed', err);
    hub.sendError(state.id, 'internal', 'Failed to persist message', {
      failedMessageId: envelope.id,
      roomId,
    });
  }
}

function handleEventPublish(state: ConnectionState, envelope: ProtocolMessage): void {
  if (state.kind !== 'bot') {
    hub.sendError(state.id, 'forbidden', 'Only bots can event.publish', {
      failedMessageId: envelope.id,
    });
    return;
  }

  const payload = envelope.payload as EventPublishPayload;
  const roomId = payload?.roomId ?? envelope.roomId;
  if (!roomId || !payload?.kind) {
    hub.sendError(state.id, 'invalid_payload', 'event.publish requires roomId and kind', {
      failedMessageId: envelope.id,
    });
    return;
  }

  if (!isRoomMember(roomId, state.actor.id)) {
    hub.sendError(state.id, 'forbidden', 'Join the room before publishing events', {
      failedMessageId: envelope.id,
      roomId,
    });
    return;
  }
  if (!state.rooms.has(roomId)) {
    hub.sendError(state.id, 'forbidden', 'Subscribe with room.join before publishing events', {
      failedMessageId: envelope.id,
      roomId,
    });
    return;
  }

  // Wake ack: live fan-out only. Not history, not in-flight, not a new wake.
  if (payload.kind === 'wake') {
    const messageId = payload.data?.messageId;
    if (typeof messageId !== 'string' || !messageId.trim()) {
      hub.sendError(state.id, 'invalid_payload', 'wake requires data.messageId', {
        failedMessageId: envelope.id,
        roomId,
      });
      return;
    }
    const wakePayload = {
      eventId: newId('evt'),
      roomId,
      actor: state.actor,
      kind: payload.kind,
      createdAt: nowIso(),
      data: { messageId },
      ...(envelope.correlationId !== undefined
        ? { correlationId: envelope.correlationId }
        : {}),
    };
    hub.broadcastToRoomIncludingSender(
      roomId,
      makeEnvelope(MessageTypes.EventNew, wakePayload, {
        roomId,
        senderId: state.actor.id,
        ...(envelope.correlationId ? { correlationId: envelope.correlationId } : {}),
      }),
    );
    return;
  }

  const taskId = payload.taskId ?? envelope.correlationId ?? envelope.id;

  // In-flight busy: when starting a new task while one is open, return explicit error.
  if (payload.kind === 'thinking' || payload.kind === 'status') {
    if (hub.hasInFlight(state.id, roomId) && hub.get(state.id)?.inFlightByRoom.get(roomId) !== taskId) {
      hub.sendError(state.id, 'in_flight_limit', 'Bot already has an in-flight task in this room', {
        failedMessageId: envelope.id,
        roomId,
        details: { maxInFlightTasksPerBotPerRoom: ProtocolLimits.maxInFlightTasksPerBotPerRoom },
      });
      return;
    }
    hub.setInFlight(state.id, roomId, taskId);
  }
  if (payload.kind === 'completed' || payload.kind === 'failed') {
    hub.clearInFlight(state.id, roomId);
  }

  // MVP: deliver event.new to all current room subscribers (same as message.new).
  const eventPayload = {
    eventId: newId('evt'),
    roomId,
    actor: state.actor,
    kind: payload.kind,
    createdAt: nowIso(),
    ...(payload.summary !== undefined ? { summary: payload.summary } : {}),
    ...(payload.data !== undefined ? { data: payload.data } : {}),
    ...(payload.taskId !== undefined ? { taskId: payload.taskId } : { taskId }),
    ...(envelope.correlationId !== undefined
      ? { correlationId: envelope.correlationId }
      : {}),
  };

  // Keep latest in-flight chrome so room switch / re-join can rehydrate UI.
  if (payload.kind === 'completed' || payload.kind === 'failed') {
    hub.clearActiveEventsForActor(roomId, state.actor.id);
  } else {
    hub.upsertActiveEvent(eventPayload);
  }

  hub.broadcastToRoomIncludingSender(
    roomId,
    makeEnvelope(MessageTypes.EventNew, eventPayload, {
      roomId,
      senderId: state.actor.id,
      ...(envelope.correlationId ? { correlationId: envelope.correlationId } : {}),
    }),
  );
}

function handlePresenceUpdate(state: ConnectionState, envelope: ProtocolMessage): void {
  const payload = envelope.payload as PresenceUpdatePayload;
  if (!payload?.status) {
    hub.sendError(state.id, 'invalid_payload', 'presence.update requires status', {
      failedMessageId: envelope.id,
    });
    return;
  }

  const roomId = payload.roomId ?? envelope.roomId;
  if (roomId) {
    hub.broadcastPresence(roomId, state.actor, payload.status);
    return;
  }

  // Broadcast to all rooms this socket is subscribed to.
  for (const rid of state.rooms) {
    hub.broadcastPresence(rid, state.actor, payload.status);
  }
}

/** Used by HTTP bot create to ensure token maps to a real bot before WS. */
export function ensureBotExists(botId: string): ActorRef | undefined {
  const bot = getBotById(botId);
  return bot ? botToActor(bot) : undefined;
}
