import { Router, type Response } from 'express';
import {
  MessageTypes,
  ProtocolLimits,
  roomAutoActPolicyForFlow,
  type RoomAutoActPolicy,
} from '@chatao/protocol';
import {
  botSessionToPublic,
  getBotSession,
  listBotSessions,
  upsertBotSession,
} from '../repos/bot-sessions.js';
import {
  createBot,
  createBotToken,
  deleteBot,
  listBots,
  listBotTokens,
  getBotById,
  getBotTokenById,
  revokeBotToken,
  botToActor,
  botCapabilities,
  parseBotAutoAct,
  parseCapabilityList,
  tokenToPublic,
  updateBotProfile,
  userOwnsBot,
} from '../repos/bots.js';
import {
  clearRoomMessages,
  deleteRoomMessages,
  insertMessage,
  IdempotencyConflictError,
  ReplyAlreadySentError,
  listRoomMessages,
  getMessageById,
} from '../repos/messages.js';
import { finalizeMessageNewPayload } from '../ws/message-new-payload.js';
import { prepareDurableMessage } from '../ws/prepare-message.js';
import { publishFlowSystemMessage } from '../ws/system-message.js';
import {
  createFlow,
  deleteFlow,
  getFlowById,
  listFlows,
  parseFlowGraphInput,
  updateFlow,
} from '../repos/flows.js';
import {
  addRoomMember,
  canClearRoomHistory,
  canJoinRoom,
  canManageRoom,
  createRoom,
  deleteRoom,
  getRoomById,
  isAdminUser,
  isRoomMember,
  listRoomMembers,
  listRoomsForActor,
  listRoomsVisibleToUser,
  membersToActors,
  removeRoomMember,
  updateRoom,
  userOwnsRoom,
  type RoomVisibility,
} from '../repos/rooms.js';

const PUBLIC_ROOM_POLICIES = new Set<RoomAutoActPolicy>(['always', 'mention', 'decide']);

/** Public room override names only. Leftover stored strings are not accepted here. */
function parsePublicRoomPolicy(raw: unknown): RoomAutoActPolicy | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim() as RoomAutoActPolicy;
  return PUBLIC_ROOM_POLICIES.has(value) ? value : undefined;
}
import {
  authenticateUser,
  createSession,
  createUser,
  deleteSession,
  getUserByUsername,
  updateUserAvatar,
  updateUserDisplayName,
  updateUserPassword,
  userToActor,
  type UserRow,
} from '../repos/users.js';
import { clearActiveInterlocutor } from '../repos/active-interlocutor.js';
import { verifyPassword } from '../util/passwords.js';
import { collaboration } from '../ws/collaboration.js';
import { makeEnvelope } from '../ws/envelopes.js';
import { detachActorFromRoom, joinConnectedActorToRoom } from '../ws/handler.js';
import { hub } from '../ws/hub.js';
import {
  AttachmentValidationError,
  parseAttachmentIds,
} from '../repos/attachments.js';
import {
  downloadAttachmentHandler,
  uploadAttachmentHandler,
} from './attachments.js';
import { exportTimelineHandler, listExportFolders } from './export-timeline.js';
import {
  clearSessionCookie,
  readSessionToken,
  requireBot,
  requireUser,
  requireUserOrBot,
  setSessionCookie,
  type AuthedRequest,
} from './middleware.js';

export function buildApiRouter(): Router {
  const api = Router();

  api.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'chatao-server', protocol: '1.0' });
  });

  // Attachment bytes. Upload is raw binary; download serves the bytes.
  // Both accept a human session or a bot token, with room membership
  // required either way — a bot member (e.g. Minutes Reader) must be
  // able to read the screenshots another member attached.
  api.post('/rooms/:roomId/attachments', requireUserOrBot, uploadAttachmentHandler);
  api.get('/attachments/:id', requireUserOrBot, downloadAttachmentHandler);

  // Timeline export: one collaboration segment -> Markdown file, folder = topic.
  api.get('/export/folders', requireUser, listExportFolders);
  api.post('/export/timeline', requireUser, exportTimelineHandler);

  // --- Auth ------------------------------------------------------------------

  api.post('/auth/register', (req, res) => {
    const { username, password, displayName } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'invalid_payload', message: 'username and password required' });
      return;
    }
    if (username.trim().length < 2 || password.length < 4) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'username min 2 chars, password min 4 chars',
      });
      return;
    }
    if (getUserByUsername(username)) {
      res.status(409).json({ error: 'conflict', message: 'Username already taken' });
      return;
    }

    const user = createUser({
      username,
      password,
      ...(typeof displayName === 'string' ? { displayName } : {}),
    });
    const session = createSession(user.id);
    setSessionCookie(res, session.token);
    res.status(201).json({
      user: publicUser(user),
      sessionToken: session.token,
    });
  });

  api.post('/auth/login', (req, res) => {
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'invalid_payload', message: 'username and password required' });
      return;
    }
    const user = authenticateUser(username, password);
    if (!user) {
      res.status(401).json({ error: 'unauthorized', message: 'Invalid credentials' });
      return;
    }
    const session = createSession(user.id);
    setSessionCookie(res, session.token);
    res.json({
      user: publicUser(user),
      sessionToken: session.token,
    });
  });

  api.post('/auth/logout', (req, res) => {
    const token = readSessionToken(req);
    if (token) deleteSession(token);
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  api.get('/auth/me', requireUser, (req: AuthedRequest, res) => {
    res.json({ user: publicUser(req.user!) });
  });

  api.patch('/auth/me', requireUser, (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const hasAvatar = Object.prototype.hasOwnProperty.call(body, 'avatarUrl');
    const hasDisplayName = Object.prototype.hasOwnProperty.call(body, 'displayName');
    const hasPassword =
      typeof body.currentPassword === 'string' || typeof body.newPassword === 'string';

    if (!hasAvatar && !hasDisplayName && !hasPassword) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'Provide displayName, avatarUrl and/or currentPassword + newPassword',
      });
      return;
    }

    // Validate everything before applying anything, so a bad field
    // cannot leave a half-applied profile update behind.
    if (hasDisplayName && (typeof body.displayName !== 'string' || !body.displayName.trim())) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'displayName must be a non-empty string',
      });
      return;
    }
    if (hasAvatar && body.avatarUrl !== null && typeof body.avatarUrl !== 'string') {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'avatarUrl must be a string or null',
      });
      return;
    }

    let user = req.user!;

    if (hasPassword) {
      const currentPassword =
        typeof body.currentPassword === 'string' ? body.currentPassword : '';
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
      if (!currentPassword || !newPassword) {
        res.status(400).json({
          error: 'invalid_payload',
          message: 'currentPassword and newPassword required to change password',
        });
        return;
      }
      if (newPassword.length < 4) {
        res.status(400).json({
          error: 'invalid_payload',
          message: 'password min 4 chars',
        });
        return;
      }
      if (!verifyPassword(currentPassword, user.password_hash)) {
        res.status(403).json({
          error: 'forbidden',
          message: 'Current password is incorrect',
        });
        return;
      }
      const updated = updateUserPassword(user.id, newPassword);
      if (!updated) {
        res.status(404).json({ error: 'not_found', message: 'User not found' });
        return;
      }
      user = updated;
    }

    if (hasDisplayName) {
      const updated = updateUserDisplayName(user.id, body.displayName);
      if (!updated) {
        res.status(404).json({ error: 'not_found', message: 'User not found' });
        return;
      }
      user = updated;
    }

    if (hasAvatar) {
      const raw = body.avatarUrl;
      const updated = updateUserAvatar(user.id, raw);
      if (!updated) {
        res.status(404).json({ error: 'not_found', message: 'User not found' });
        return;
      }
      user = updated;
    }

    res.json({ user: publicUser(user) });
  });

  // --- Rooms -----------------------------------------------------------------

  api.get('/rooms', requireUser, (req: AuthedRequest, res) => {
    res.json({ rooms: listRoomsVisibleToUser(req.user!) });
  });

  api.post('/rooms', requireUser, (req: AuthedRequest, res) => {
    const { name, visibility, autoActPolicy } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'invalid_payload', message: 'name required' });
      return;
    }
    let roomVisibility: RoomVisibility | undefined;
    if (visibility !== undefined) {
      if (visibility !== 'public' && visibility !== 'private') {
        res.status(400).json({
          error: 'invalid_payload',
          message: 'visibility must be public or private',
        });
        return;
      }
      roomVisibility = visibility;
    }
    if (autoActPolicy !== undefined && !parsePublicRoomPolicy(autoActPolicy)) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'autoActPolicy must be always, mention, or decide',
      });
      return;
    }
    const room = createRoom({
      name,
      createdBy: req.user!.id,
      ...(roomVisibility ? { visibility: roomVisibility } : {}),
      ...(parsePublicRoomPolicy(autoActPolicy)
        ? { autoActPolicy: parsePublicRoomPolicy(autoActPolicy)! }
        : {}),
    });
    res.status(201).json({ room });
  });

  api.get('/rooms/:roomId', requireUser, (req: AuthedRequest, res) => {
    const room = getRoomById(req.params.roomId!);
    if (!room) {
      res.status(404).json({ error: 'not_found', message: 'Room not found' });
      return;
    }
    if (!canJoinRoom(room, req.user!.id)) {
      res.status(403).json({ error: 'forbidden', message: 'Room not available' });
      return;
    }
    res.json({
      room,
      members: membersToActors(room.id),
    });
  });

  const updateRoomHandler = (req: AuthedRequest, res: import('express').Response) => {
    const room = getRoomById(req.params.roomId!);
    if (!room) {
      res.status(404).json({ error: 'not_found', message: 'Room not found' });
      return;
    }
    if (!userOwnsRoom(room, req.user!.id)) {
      res.status(403).json({
        error: 'forbidden',
        message: 'Only the room creator can update this room',
      });
      return;
    }

    const body = req.body ?? {};
    const hasName = typeof body.name === 'string';
    const hasVisibility =
      body.visibility === 'public' || body.visibility === 'private';
    const policy = parsePublicRoomPolicy(body.autoActPolicy);
    const hasPolicy = body.autoActPolicy !== undefined;
    if ('botSequence' in body) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'botSequence is not a room setting; assign a flow',
      });
      return;
    }
    const hasFlow = Object.prototype.hasOwnProperty.call(body, 'flowId');
    let flowId: string | null | undefined;
    if (hasFlow) {
      const raw = body.flowId;
      // null clears the flow (Smart mode). A blank id is Manual mode with no flow.
      if (raw === null) {
        flowId = null;
      } else if (typeof raw === 'string' && !raw.trim()) {
        res.status(400).json({
          error: 'invalid_payload',
          message: 'A flow id is required',
        });
        return;
      } else if (typeof raw === 'string' && getFlowById(raw.trim())) {
        flowId = raw.trim();
      } else {
        res.status(400).json({
          error: 'invalid_payload',
          message: 'flowId must be an existing flow id or null',
        });
        return;
      }
    }

    if (body.visibility !== undefined && !hasVisibility) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'visibility must be public or private',
      });
      return;
    }

    if (hasPolicy && !policy) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'autoActPolicy must be always, mention, or decide',
      });
      return;
    }

    const nextFlowId = hasFlow ? (flowId ?? null) : room.flowId;
    if (nextFlowId && hasPolicy && policy !== 'mention') {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'A room with a flow must use autoActPolicy mention',
      });
      return;
    }

    if ('autoActContinuity' in body) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'autoActContinuity is not a room setting',
      });
      return;
    }

    if (!hasName && !hasVisibility && !policy && !hasFlow) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'Provide name, visibility, autoActPolicy, and/or flowId',
      });
      return;
    }

    const updated = updateRoom(room.id, {
      ...(hasName ? { name: body.name as string } : {}),
      ...(hasVisibility ? { visibility: body.visibility as RoomVisibility } : {}),
      ...(hasPolicy || nextFlowId
        ? {
            autoActPolicy: roomAutoActPolicyForFlow(
              nextFlowId,
              policy ?? room.autoActPolicy,
            ),
          }
        : {}),
      ...(hasFlow ? { flowId: flowId ?? null } : {}),
    });
    if (!updated) {
      res.status(400).json({
        error: 'invalid_payload',
        message: hasName ? 'name required' : 'invalid room update',
      });
      return;
    }
    res.json({ room: updated });
  };

  api.patch('/rooms/:roomId', requireUser, updateRoomHandler);
  api.put('/rooms/:roomId', requireUser, updateRoomHandler);

  api.delete('/rooms/:roomId', requireUser, (req: AuthedRequest, res) => {
    const room = getRoomById(req.params.roomId!);
    if (!room) {
      res.status(404).json({ error: 'not_found', message: 'Room not found' });
      return;
    }
    if (!userOwnsRoom(room, req.user!.id)) {
      res.status(403).json({
        error: 'forbidden',
        message: 'Only the room creator can delete this room',
      });
      return;
    }
    const roomId = room.id;
    const ok = deleteRoom(roomId);
    if (!ok) {
      res.status(404).json({ error: 'not_found', message: 'Room not found' });
      return;
    }
    hub.clearRoom(roomId);
    res.json({ ok: true, roomId });
  });

  api.post('/rooms/:roomId/join', requireUser, (req: AuthedRequest, res) => {
    const room = getRoomById(req.params.roomId!);
    if (!room) {
      res.status(404).json({ error: 'not_found', message: 'Room not found' });
      return;
    }
    if (!canJoinRoom(room, req.user!.id)) {
      res.status(403).json({
        error: 'forbidden',
        message: 'Private room — membership required',
      });
      return;
    }
    const member = addRoomMember({
      roomId: room.id,
      actorId: req.user!.id,
      actorKind: 'user',
      displayName: req.user!.display_name,
    });
    res.json({ member, members: listRoomMembers(room.id) });
  });

  /**
   * Invite an existing bot into a room as durable membership.
   * Does not start the bot process. If the bot is already connected, subscribe that
   * socket now so peers see it online (same presence as a seeded room it joined at
   * connect). On a later connect it still discovers memberships via
   * GET /api/bots/me/rooms and re-`room.join`s. Optional CHATAO_ROOM_ID still
   * joins/ensures that room.
   */
  api.post('/rooms/:roomId/bots', requireUser, (req: AuthedRequest, res) => {
    const room = getRoomById(req.params.roomId!);
    if (!room) {
      res.status(404).json({ error: 'not_found', message: 'Room not found' });
      return;
    }
    if (!isRoomMember(room.id, req.user!.id)) {
      res.status(403).json({
        error: 'forbidden',
        message: 'Join the room before inviting bots',
      });
      return;
    }

    const botId = typeof req.body?.botId === 'string' ? req.body.botId.trim() : '';
    if (!botId) {
      res.status(400).json({ error: 'invalid_payload', message: 'botId required' });
      return;
    }
    const bot = getBotById(botId);
    if (!bot) {
      res.status(404).json({ error: 'not_found', message: 'Bot not found' });
      return;
    }

    const member = addRoomMember({
      roomId: room.id,
      actorId: bot.id,
      actorKind: 'bot',
      displayName: bot.name,
    });
    // Already-connected bots never re-fetch memberships until reconnect, so a
    // new room stayed offline. Join the live socket the same way connect does.
    joinConnectedActorToRoom(bot.id, room.id);
    res.status(201).json({
      member,
      bot: botToActor(bot),
      members: membersToActors(room.id),
      note: 'Bot is a durable room member. If it is already connected, it joins this room now. Otherwise it auto-joins on start (CHATAO_BOT_TOKEN; CHATAO_ROOM_ID optional).',
    });
  });

  /**
   * Remove another human or bot from the room. Owner or admin.
   * Self-removal is rejected so the caller's live session is left intact.
   */
  api.delete('/rooms/:roomId/members/:actorId', requireUser, (req: AuthedRequest, res) => {
    const room = getRoomById(req.params.roomId!);
    if (!room) {
      res.status(404).json({ error: 'not_found', message: 'Room not found' });
      return;
    }
    if (!canManageRoom(room, req.user!)) {
      res.status(403).json({
        error: 'forbidden',
        message: 'Only the room owner or an admin can remove members',
      });
      return;
    }
    const actorId = req.params.actorId?.trim() ?? '';
    if (!actorId) {
      res.status(400).json({ error: 'invalid_payload', message: 'actorId required' });
      return;
    }
    if (actorId === req.user!.id) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'Removing yourself from the room is not supported here',
      });
      return;
    }
    if (!isRoomMember(room.id, actorId)) {
      res.status(404).json({ error: 'not_found', message: 'Member not found' });
      return;
    }
    removeRoomMember(room.id, actorId);
    detachActorFromRoom(actorId, room.id);
    res.json({ ok: true, roomId: room.id, members: membersToActors(room.id) });
  });

  // --- Messages --------------------------------------------------------------

  api.get('/rooms/:roomId/messages', requireUser, (req: AuthedRequest, res) => {
    const roomId = req.params.roomId!;
    const room = getRoomById(roomId);
    if (!room) {
      res.status(404).json({ error: 'not_found', message: 'Room not found' });
      return;
    }
    if (!isRoomMember(roomId, req.user!.id)) {
      res.status(403).json({ error: 'forbidden', message: 'Not a room member' });
      return;
    }
    const limit = Number(req.query.limit ?? ProtocolLimits.defaultHistoryLimit);
    const before = typeof req.query.before === 'string' ? req.query.before : undefined;
    const messages = listRoomMessages(roomId, Number.isFinite(limit) ? limit : 50, before);
    res.json({ messages });
  });

  /** Clear the caller's follow-up (active interlocutor) bot in a room. */
  api.delete('/rooms/:roomId/active-bot', requireUser, (req: AuthedRequest, res) => {
    const roomId = req.params.roomId!;
    const room = getRoomById(roomId);
    if (!room) {
      res.status(404).json({ error: 'not_found', message: 'Room not found' });
      return;
    }
    if (!isRoomMember(roomId, req.user!.id)) {
      res.status(403).json({ error: 'forbidden', message: 'Not a room member' });
      return;
    }
    clearActiveInterlocutor(roomId, req.user!.id);
    res.json({ ok: true, roomId });
  });

  /** Permanently clear durable message history for one room (owner or admin). */
  api.delete('/rooms/:roomId/messages', requireUser, (req: AuthedRequest, res) => {
    const roomId = req.params.roomId!;
    const room = getRoomById(roomId);
    if (!room) {
      res.status(404).json({ error: 'not_found', message: 'Room not found' });
      return;
    }
    if (!canClearRoomHistory(room, req.user!)) {
      res.status(403).json({
        error: 'forbidden',
        message: 'Only the room owner or an admin can clear history',
      });
      return;
    }
    const deleted = clearRoomMessages(roomId);
    res.json({ ok: true, roomId, deleted });
  });

  function removeDurableMessages(
    req: AuthedRequest,
    res: Response,
    scope: 'one' | 'earlier',
  ): void {
    const roomId = req.params.roomId ?? '';
    const messageId = req.params.messageId ?? '';
    const room = getRoomById(roomId);
    if (!room) {
      res.status(404).json({ error: 'not_found', message: 'Room not found' });
      return;
    }
    if (!isRoomMember(roomId, req.user!.id)) {
      res.status(403).json({ error: 'forbidden', message: 'Not a room member' });
      return;
    }
    const messageIds = deleteRoomMessages(roomId, messageId, scope);
    if (!messageIds) {
      res.status(404).json({ error: 'not_found', message: 'Message not found' });
      return;
    }
    hub.broadcastToRoomIncludingSender(
      roomId,
      makeEnvelope(
        MessageTypes.MessageDeleted,
        { roomId, messageIds },
        { roomId, senderId: req.user!.id },
      ),
    );
    res.json({ ok: true, roomId, messageIds, deleted: messageIds.length });
  }

  /** Delete this message and every earlier one. Later messages stay. */
  api.delete(
    '/rooms/:roomId/messages/:messageId/earlier',
    requireUser,
    (req: AuthedRequest, res) => {
      removeDurableMessages(req, res, 'earlier');
    },
  );

  /** Delete one durable message. */
  api.delete('/rooms/:roomId/messages/:messageId', requireUser, (req: AuthedRequest, res) => {
    removeDurableMessages(req, res, 'one');
  });

  api.post('/rooms/:roomId/messages', requireUser, (req: AuthedRequest, res) => {
    const roomId = req.params.roomId!;
    const room = getRoomById(roomId);
    if (!room) {
      res.status(404).json({ error: 'not_found', message: 'Room not found' });
      return;
    }
    if (!isRoomMember(roomId, req.user!.id)) {
      res.status(403).json({ error: 'forbidden', message: 'Not a room member' });
      return;
    }

    const { text, mentions, replyToMessageId, clientMessageId, correlationId } = req.body ?? {};
    const attachmentIds = parseAttachmentIds(req.body?.attachmentIds);
    if (attachmentIds === null) {
      res
        .status(400)
        .json({ error: 'invalid_payload', message: 'attachmentIds must be an array of strings' });
      return;
    }
    // Empty text is allowed when the message carries attachments.
    if (typeof text !== 'string' || (!text.length && !attachmentIds?.length)) {
      res.status(400).json({ error: 'invalid_payload', message: 'text required' });
      return;
    }

    try {
      const sender = userToActor(req.user!);
      const prepared = prepareDurableMessage({
        roomId,
        sender,
        text,
        ...(Array.isArray(mentions) ? { mentions } : {}),
      });
      const message = insertMessage({
        roomId,
        sender,
        text: prepared.text,
        ...(prepared.mentions.length ? { mentions: prepared.mentions } : {}),
        ...(attachmentIds?.length ? { attachmentIds } : {}),
        ...(typeof replyToMessageId === 'string' ? { replyToMessageId } : {}),
        ...(typeof clientMessageId === 'string' ? { clientMessageId } : {}),
        ...(typeof correlationId === 'string' ? { correlationId } : {}),
      });
      const chainId = message.correlationId ?? message.id;
      const collaborationDepth = collaboration.recordAccepted({
        correlationId: chainId,
        sender,
      });
      const newPayload = finalizeMessageNewPayload(message, collaborationDepth);
      hub.broadcastToRoomIncludingSender(
        roomId,
        makeEnvelope(MessageTypes.MessageNew, newPayload, {
          roomId,
          senderId: message.sender.id,
          correlationId: chainId,
        }),
      );
      if (prepared.systemMessage) {
        publishFlowSystemMessage({
          roomId,
          systemMessage: prepared.systemMessage,
          correlationId: chainId,
          collaborationDepth,
        });
      }
      res.status(201).json(newPayload);
    } catch (err) {
      if (err instanceof IdempotencyConflictError) {
        res.status(200).json({ message: err.existing, replayed: true });
        return;
      }
      if (err instanceof ReplyAlreadySentError) {
        res.status(409).json({
          error: 'reply_already_sent',
          message: 'This bot already replied to that message',
        });
        return;
      }
      if (err instanceof AttachmentValidationError) {
        res.status(400).json({ error: 'invalid_attachment', message: err.message });
        return;
      }
      console.error(err);
      res.status(500).json({ error: 'internal', message: 'Failed to create message' });
    }
  });

  api.get('/messages/:messageId', requireUser, (req, res) => {
    const message = getMessageById(req.params.messageId!);
    if (!message) {
      res.status(404).json({ error: 'not_found', message: 'Message not found' });
      return;
    }
    res.json({ message });
  });

  // --- Flows -----------------------------------------------------------------

  api.get('/flows', requireUser, (_req, res) => {
    res.json({ flows: listFlows() });
  });

  api.post('/flows', requireUser, (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      res.status(400).json({ error: 'invalid_payload', message: 'name required' });
      return;
    }
    const parsed = parseFlowGraphInput(body.graph ?? { nodes: [], edges: [] });
    if (!parsed.ok) {
      res.status(400).json({ error: 'invalid_payload', message: parsed.message });
      return;
    }
    const flow = createFlow({ name, graph: parsed.graph, createdBy: req.user!.id });
    res.status(201).json({ flow });
  });

  api.get('/flows/:flowId', requireUser, (req, res) => {
    const flow = getFlowById(req.params.flowId!);
    if (!flow) {
      res.status(404).json({ error: 'not_found', message: 'Flow not found' });
      return;
    }
    res.json({ flow });
  });

  api.patch('/flows/:flowId', requireUser, (req: AuthedRequest, res) => {
    const flow = getFlowById(req.params.flowId!);
    if (!flow) {
      res.status(404).json({ error: 'not_found', message: 'Flow not found' });
      return;
    }
    if (flow.created_by !== req.user!.id && !isAdminUser(req.user!)) {
      res.status(403).json({
        error: 'forbidden',
        message: 'Only the flow creator or an admin can edit this flow',
      });
      return;
    }
    const body = req.body ?? {};
    const hasName = typeof body.name === 'string';
    const hasGraph = body.graph !== undefined;
    if (!hasName && !hasGraph) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'Provide name and/or graph',
      });
      return;
    }
    const name = hasName ? body.name.trim() : undefined;
    if (hasName && !name) {
      res.status(400).json({ error: 'invalid_payload', message: 'name required' });
      return;
    }
    let graph: ReturnType<typeof parseFlowGraphInput> | undefined;
    if (hasGraph) {
      graph = parseFlowGraphInput(body.graph);
      if (!graph.ok) {
        res.status(400).json({ error: 'invalid_payload', message: graph.message });
        return;
      }
    }
    const updated = updateFlow(flow.id, {
      ...(name ? { name } : {}),
      ...(graph && graph.ok ? { graph: graph.graph } : {}),
    });
    if (!updated) {
      res.status(400).json({ error: 'invalid_payload', message: 'invalid flow update' });
      return;
    }
    res.json({ flow: updated });
  });

  api.delete('/flows/:flowId', requireUser, (req: AuthedRequest, res) => {
    const flow = getFlowById(req.params.flowId!);
    if (!flow) {
      res.status(404).json({ error: 'not_found', message: 'Flow not found' });
      return;
    }
    if (flow.created_by !== req.user!.id && !isAdminUser(req.user!)) {
      res.status(403).json({
        error: 'forbidden',
        message: 'Only the flow creator or an admin can delete this flow',
      });
      return;
    }
    deleteFlow(flow.id);
    res.json({ ok: true, flowId: flow.id });
  });

  // --- Bots ------------------------------------------------------------------

  api.get('/bots', requireUser, (req: AuthedRequest, res) => {
    const mine =
      req.query.mine === '1' ||
      req.query.mine === 'true' ||
      req.query.owned === '1' ||
      req.query.owned === 'true';
    const bots = (mine ? listBots().filter((b) => b.created_by === req.user!.id) : listBots()).map(
      (b) => ({
        ...botToActor(b),
        capabilities: botCapabilities(b),
        description: b.description,
        createdAt: b.created_at,
        createdBy: b.created_by,
        online: hub.isActorOnline(b.id),
        rooms: listRoomsForActor(b.id).map((r) => ({ id: r.id, name: r.name })),
      }),
    );
    res.json({ bots });
  });

  api.post('/bots', requireUser, (req: AuthedRequest, res) => {
    // `role` in the body is accepted and ignored (removed 2026-12-18).
    const { name, avatarUrl, description, capabilities, autoAct, tokenLabel, model } =
      req.body ?? {};
    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'invalid_payload', message: 'name required' });
      return;
    }
    if (typeof description !== 'string' || !description.trim()) {
      res.status(400).json({ error: 'invalid_payload', message: 'duty required' });
      return;
    }
    const caps = parseCapabilityList(capabilities);
    if (!caps) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'capabilities required',
      });
      return;
    }
    const replyPolicy =
      autoAct === undefined || autoAct === null || autoAct === ''
        ? 'mention'
        : parseBotAutoAct(autoAct);
    if (!replyPolicy) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'reply policy must be always or mention',
      });
      return;
    }
    const { bot, token, tokenMeta } = createBot({
      name,
      createdBy: req.user!.id,
      description,
      capabilities: caps,
      autoAct: replyPolicy,
      ...(typeof model === 'string' && model.trim() ? { model: model.trim() } : {}),
      ...(typeof avatarUrl === 'string' ? { avatarUrl } : {}),
      ...(typeof tokenLabel === 'string' ? { tokenLabel } : {}),
    });
    res.status(201).json({
      bot: { ...botToActor(bot), createdBy: bot.created_by, createdAt: bot.created_at },
      description: bot.description,
      capabilities: botCapabilities(bot),
      token,
      tokenMeta,
      warning: 'Store the token now; it cannot be retrieved again.',
    });
  });

  api.get('/bots/:botId', requireUser, (req, res) => {
    const bot = getBotById(req.params.botId!);
    if (!bot) {
      res.status(404).json({ error: 'not_found', message: 'Bot not found' });
      return;
    }
    res.json({
      bot: { ...botToActor(bot), createdBy: bot.created_by, createdAt: bot.created_at },
      capabilities: botCapabilities(bot),
      description: bot.description,
      createdAt: bot.created_at,
      createdBy: bot.created_by,
      online: hub.isActorOnline(bot.id),
      rooms: listRoomsForActor(bot.id).map((r) => ({ id: r.id, name: r.name })),
    });
  });

  const renameBotHandler = (req: AuthedRequest, res: import('express').Response) => {
    const bot = getBotById(req.params.botId!);
    if (!bot) {
      res.status(404).json({ error: 'not_found', message: 'Bot not found' });
      return;
    }
    if (!userOwnsBot(bot, req.user!.id)) {
      res.status(403).json({ error: 'forbidden', message: 'Only the bot owner can rename this bot' });
      return;
    }
    const rawName =
      typeof req.body?.name === 'string'
        ? req.body.name
        : typeof req.body?.displayName === 'string'
          ? req.body.displayName
          : '';
    const hasModel = req.body?.model !== undefined;
    const model =
      hasModel && typeof req.body.model === 'string' ? req.body.model.trim() : null;
    if (hasModel && req.body.model !== null && typeof req.body.model !== 'string') {
      res.status(400).json({ error: 'invalid_payload', message: 'model must be a string' });
      return;
    }
    if (model && (model.length > 128 || /\s/.test(model))) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'model must be one token, max 128 chars (empty = default)',
      });
      return;
    }
    if (!rawName.trim() && !hasModel && req.body?.description === undefined &&
        req.body?.capabilities === undefined && req.body?.autoAct === undefined) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'name or displayName required',
      });
      return;
    }
    // `role` in the body is accepted and ignored (removed 2026-12-18).
    const description =
      typeof req.body?.description === 'string' ? req.body.description : undefined;
    const avatarUrl =
      typeof req.body?.avatarUrl === 'string' ? req.body.avatarUrl : undefined;
    if (description !== undefined && !description.trim()) {
      res.status(400).json({ error: 'invalid_payload', message: 'duty required' });
      return;
    }
    const hasCapabilities = req.body?.capabilities !== undefined;
    const capabilities = hasCapabilities
      ? parseCapabilityList(req.body.capabilities)
      : undefined;
    if (hasCapabilities && !capabilities) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'capabilities required',
      });
      return;
    }
    const hasAutoAct =
      req.body?.autoAct !== undefined &&
      req.body?.autoAct !== null &&
      req.body?.autoAct !== '';
    const autoAct = hasAutoAct ? parseBotAutoAct(req.body.autoAct) : undefined;
    if (hasAutoAct && !autoAct) {
      res.status(400).json({
        error: 'invalid_payload',
        message: 'reply policy must be always or mention',
      });
      return;
    }
    const updated = updateBotProfile(bot.id, {
      ...(rawName.trim() ? { name: rawName } : {}),
      ...(hasModel ? { model } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(capabilities ? { capabilities } : {}),
      ...(autoAct ? { autoAct } : {}),
      ...(avatarUrl !== undefined ? { avatarUrl } : {}),
    });
    const actor = botToActor(updated);
    const online = hub.isActorOnline(updated.id);
    for (const room of listRoomsForActor(updated.id)) {
      hub.broadcastPresence(room.id, actor, online ? 'online' : 'offline');
    }
    res.json({
      bot: { ...actor, createdBy: updated.created_by, createdAt: updated.created_at },
      capabilities: botCapabilities(updated),
      description: updated.description,
      autoAct: actor.autoAct,
      createdAt: updated.created_at,
      createdBy: updated.created_by,
    });
  };

  api.patch('/bots/:botId', requireUser, renameBotHandler);
  api.put('/bots/:botId', requireUser, renameBotHandler);

  api.delete('/bots/:botId', requireUser, (req: AuthedRequest, res) => {
    const bot = getBotById(req.params.botId!);
    if (!bot) {
      res.status(404).json({ error: 'not_found', message: 'Bot not found' });
      return;
    }
    if (!userOwnsBot(bot, req.user!.id)) {
      res.status(403).json({ error: 'forbidden', message: 'Only the bot owner can delete this bot' });
      return;
    }
    const botId = bot.id;
    const ok = deleteBot(botId);
    if (!ok) {
      res.status(404).json({ error: 'not_found', message: 'Bot not found' });
      return;
    }
    hub.disconnectActor(botId, 'bot_deleted');
    res.json({ ok: true, botId });
  });

  // --- Bot tokens (create / list / revoke) ---------------------------------

  api.get('/bots/:botId/tokens', requireUser, (req: AuthedRequest, res) => {
    const bot = getBotById(req.params.botId!);
    if (!bot) {
      res.status(404).json({ error: 'not_found', message: 'Bot not found' });
      return;
    }
    if (!userOwnsBot(bot, req.user!.id)) {
      res.status(403).json({ error: 'forbidden', message: 'Only the bot owner can list tokens' });
      return;
    }
    const includeRevoked =
      req.query.includeRevoked === '1' || req.query.includeRevoked === 'true';
    res.json({
      tokens: listBotTokens(bot.id, { includeRevoked }).map(tokenToPublic),
    });
  });

  api.post('/bots/:botId/tokens', requireUser, (req: AuthedRequest, res) => {
    const bot = getBotById(req.params.botId!);
    if (!bot) {
      res.status(404).json({ error: 'not_found', message: 'Bot not found' });
      return;
    }
    if (!userOwnsBot(bot, req.user!.id)) {
      res.status(403).json({ error: 'forbidden', message: 'Only the bot owner can create tokens' });
      return;
    }
    const label = typeof req.body?.label === 'string' ? req.body.label : undefined;
    const { token, tokenMeta } = createBotToken(bot.id, {
      ...(label !== undefined ? { label } : {}),
    });
    res.status(201).json({
      token,
      tokenMeta,
      warning: 'Store the token now; it cannot be retrieved again.',
    });
  });

  api.post('/bots/:botId/tokens/:tokenId/revoke', requireUser, (req: AuthedRequest, res) => {
    const bot = getBotById(req.params.botId!);
    if (!bot) {
      res.status(404).json({ error: 'not_found', message: 'Bot not found' });
      return;
    }
    if (!userOwnsBot(bot, req.user!.id)) {
      res.status(403).json({ error: 'forbidden', message: 'Only the bot owner can revoke tokens' });
      return;
    }
    const tokenRow = getBotTokenById(req.params.tokenId!);
    if (!tokenRow || tokenRow.bot_id !== bot.id) {
      res.status(404).json({ error: 'not_found', message: 'Token not found' });
      return;
    }
    const revoked = revokeBotToken(tokenRow.id)!;
    res.json({ token: tokenToPublic(revoked) });
  });

  api.delete('/bots/:botId/tokens/:tokenId', requireUser, (req: AuthedRequest, res) => {
    const bot = getBotById(req.params.botId!);
    if (!bot) {
      res.status(404).json({ error: 'not_found', message: 'Bot not found' });
      return;
    }
    if (!userOwnsBot(bot, req.user!.id)) {
      res.status(403).json({ error: 'forbidden', message: 'Only the bot owner can revoke tokens' });
      return;
    }
    const tokenRow = getBotTokenById(req.params.tokenId!);
    if (!tokenRow || tokenRow.bot_id !== bot.id) {
      res.status(404).json({ error: 'not_found', message: 'Token not found' });
      return;
    }
    const revoked = revokeBotToken(tokenRow.id)!;
    res.json({ token: tokenToPublic(revoked) });
  });

  // --- Bot self (memberships + sessions) ------------------------------------
  // Auth: bot Bearer token (chtb_…). Distinct from Room Message history and
  // from the ephemeral Runtime Event stream (event.publish / event.new).

  /**
   * List durable room memberships for the authenticated bot (invite / room.join).
   * Used by bots after connect to discover rooms and re-`room.join` without
   * requiring CHATAO_ROOM_ID on every start.
   */
  api.get('/bots/me/rooms', requireBot, (req: AuthedRequest, res) => {
    const rooms = listRoomsForActor(req.bot!.id).map((r) => ({
      id: r.id,
      name: r.name,
      joinedAt: r.joined_at,
      autoActPolicy: r.autoActPolicy,
    }));
    res.json({ rooms });
  });

  api.get('/bots/me/sessions', requireBot, (req: AuthedRequest, res) => {
    const sessions = listBotSessions(req.bot!.id).map(botSessionToPublic);
    res.json({ sessions });
  });

  api.get('/bots/me/sessions/:roomId', requireBot, (req: AuthedRequest, res) => {
    const roomId = req.params.roomId!;
    const room = getRoomById(roomId);
    if (!room) {
      res.status(404).json({ error: 'not_found', message: 'Room not found' });
      return;
    }
    const session = getBotSession(req.bot!.id, roomId);
    if (!session) {
      res.status(404).json({ error: 'not_found', message: 'Bot session not found' });
      return;
    }
    res.json({ session: botSessionToPublic(session) });
  });

  api.put('/bots/me/sessions/:roomId', requireBot, (req: AuthedRequest, res) => {
    const roomId = req.params.roomId!;
    const room = getRoomById(roomId);
    if (!room) {
      res.status(404).json({ error: 'not_found', message: 'Room not found' });
      return;
    }

    const body = req.body ?? {};
    const optionalStringOrNull = (
      key: string,
    ): { ok: true; value?: string | null } | { ok: false; message: string } => {
      if (!(key in body)) return { ok: true };
      const v = body[key];
      if (v === null) return { ok: true, value: null };
      if (typeof v === 'string') return { ok: true, value: v };
      return { ok: false, message: `${key} must be string or null` };
    };

    const threadId = optionalStringOrNull('threadId');
    if (!threadId.ok) {
      res.status(400).json({ error: 'invalid_payload', message: threadId.message });
      return;
    }
    const runtimeSessionId = optionalStringOrNull('runtimeSessionId');
    if (!runtimeSessionId.ok) {
      res.status(400).json({ error: 'invalid_payload', message: runtimeSessionId.message });
      return;
    }
    const lastSeenMessageId = optionalStringOrNull('lastSeenMessageId');
    if (!lastSeenMessageId.ok) {
      res.status(400).json({ error: 'invalid_payload', message: lastSeenMessageId.message });
      return;
    }

    const session = upsertBotSession({
      botId: req.bot!.id,
      roomId,
      ...(threadId.value !== undefined ? { threadId: threadId.value } : {}),
      ...(runtimeSessionId.value !== undefined
        ? { runtimeSessionId: runtimeSessionId.value }
        : {}),
      ...(lastSeenMessageId.value !== undefined
        ? { lastSeenMessageId: lastSeenMessageId.value }
        : {}),
    });
    res.json({ session: botSessionToPublic(session) });
  });

  return api;
}

function publicUser(user: UserRow) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    avatarUrl: user.avatar_url,
    role: user.role,
    createdAt: user.created_at,
  };
}
