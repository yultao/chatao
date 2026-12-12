import type {
  ActorRef,
  PresenceStatus,
  RoomAutoActPolicy,
  RoomJoinedPayload,
} from '@chatao/protocol';
import { parseRoomAutoActPolicy } from '@chatao/protocol';

/**
 * Merge participant snapshots, preferring newer non-empty discovery fields.
 * Message senders may omit optional fields; presence / room.joined usually have them.
 */
export function mergeActorRef(prev: ActorRef | undefined, next: ActorRef): ActorRef {
  if (!prev) return { ...next };
  const merged: ActorRef = {
    id: next.id,
    kind: next.kind,
  };
  const displayName = next.displayName ?? prev.displayName;
  const avatarUrl = next.avatarUrl ?? prev.avatarUrl;
  const role = next.role ?? prev.role;
  const description = next.description ?? prev.description;
  const capabilities =
    next.capabilities && next.capabilities.length > 0
      ? next.capabilities
      : prev.capabilities;
  const autoAct = next.autoAct ?? prev.autoAct;
  const runtime = next.runtime ?? prev.runtime;
  if (displayName !== undefined) merged.displayName = displayName;
  if (avatarUrl !== undefined) merged.avatarUrl = avatarUrl;
  if (role !== undefined) merged.role = role;
  if (description !== undefined) merged.description = description;
  if (capabilities !== undefined) merged.capabilities = capabilities;
  if (autoAct !== undefined) merged.autoAct = autoAct;
  if (runtime !== undefined) merged.runtime = runtime;
  return merged;
}

export interface RoomParticipant extends ActorRef {
  presence?: PresenceStatus;
}

/** Room-level auto-act settings from `room.joined` (and membership list). */
export interface RoomAutoActSettings {
  autoActPolicy: RoomAutoActPolicy;
  autoActContinuity: boolean;
}

/**
 * Local per-room roster maintained by the SDK from `room.joined` and
 * `presence.changed` (which also carries discovery profile refreshes).
 * Also caches room `autoActPolicy` / `autoActContinuity` for `shouldAutoAct`.
 */
export class RoomContext {
  private readonly rooms = new Map<string, Map<string, RoomParticipant>>();
  private readonly roomSettings = new Map<string, RoomAutoActSettings>();

  /** Replace or seed the full member list for a room (typically from room.joined). */
  setMembers(roomId: string, members: ActorRef[]): void {
    const map = new Map<string, RoomParticipant>();
    for (const member of members) {
      map.set(member.id, { ...member });
    }
    this.rooms.set(roomId, map);
  }

  /**
   * Apply `room.joined` members + room auto-act settings in one shot.
   * Prefer this over calling `setMembers` alone so `shouldAutoAct` can read policy.
   */
  applyRoomJoined(payload: RoomJoinedPayload): void {
    if (payload.members) {
      this.setMembers(payload.roomId, payload.members);
    }
    this.setRoomAutoAct(payload.roomId, {
      autoActPolicy: parseRoomAutoActPolicy(payload.autoActPolicy),
      autoActContinuity: payload.autoActContinuity !== false,
    });
  }

  setRoomAutoAct(roomId: string, settings: RoomAutoActSettings): void {
    this.roomSettings.set(roomId, {
      autoActPolicy: parseRoomAutoActPolicy(settings.autoActPolicy),
      autoActContinuity: settings.autoActContinuity !== false,
    });
  }

  getRoomAutoAct(roomId: string): RoomAutoActSettings | undefined {
    return this.roomSettings.get(roomId);
  }

  /** Upsert one participant (join / presence / profile refresh). */
  upsertParticipant(
    roomId: string,
    actor: ActorRef,
    presence?: PresenceStatus,
  ): RoomParticipant {
    const map = this.rooms.get(roomId) ?? new Map<string, RoomParticipant>();
    const prev = map.get(actor.id);
    const merged: RoomParticipant = {
      ...mergeActorRef(prev, actor),
      ...(presence !== undefined
        ? { presence }
        : prev?.presence !== undefined
          ? { presence: prev.presence }
          : {}),
    };
    map.set(actor.id, merged);
    this.rooms.set(roomId, map);
    return merged;
  }

  removeParticipant(roomId: string, actorId: string): void {
    this.rooms.get(roomId)?.delete(actorId);
  }

  clearRoom(roomId: string): void {
    this.rooms.delete(roomId);
    this.roomSettings.delete(roomId);
  }

  getMembers(roomId: string): RoomParticipant[] {
    const map = this.rooms.get(roomId);
    if (!map) return [];
    return [...map.values()];
  }

  getBots(roomId: string): RoomParticipant[] {
    return this.getMembers(roomId).filter((m) => m.kind === 'bot');
  }

  getParticipant(roomId: string, actorId: string): RoomParticipant | undefined {
    return this.rooms.get(roomId)?.get(actorId);
  }
}
