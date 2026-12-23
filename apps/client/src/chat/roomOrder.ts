import type { Room } from '../api/types';
import { titleCaseRoomName } from './roomTitle';

export type RoomStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

/** Last opened room, keyed per signed-in user. */
export function lastRoomStorageKey(userId: string): string {
  return `chatao.lastRoomId.${userId}`;
}

/**
 * Left-rail order: the title the list shows, then room id.
 * Same names stay in a fixed order across reloads.
 */
export function compareRooms(a: Room, b: Room): number {
  const byName = titleCaseRoomName(a.name).localeCompare(
    titleCaseRoomName(b.name),
    'en',
    { sensitivity: 'base' },
  );
  if (byName !== 0) return byName;
  return a.id.localeCompare(b.id);
}

export function sortRooms(rooms: Room[]): Room[] {
  return [...rooms].sort(compareRooms);
}

export function readLastRoomId(
  storage: RoomStorage | null,
  userId: string,
): string | null {
  if (!storage || !userId) return null;
  try {
    const value = storage.getItem(lastRoomStorageKey(userId));
    return value && value.trim() ? value : null;
  } catch {
    return null;
  }
}

export function writeLastRoomId(
  storage: RoomStorage | null,
  userId: string,
  roomId: string,
): void {
  if (!storage || !userId || !roomId) return;
  try {
    storage.setItem(lastRoomStorageKey(userId), roomId);
  } catch {
    /* private mode or quota — the in-memory selection still applies */
  }
}

/**
 * Open the last room when it is still in the list.
 * Otherwise open the first room in the sorted list.
 */
export function pickStartupRoomId(
  rooms: Room[],
  lastRoomId: string | null,
): string | null {
  if (lastRoomId && rooms.some((room) => room.id === lastRoomId)) {
    return lastRoomId;
  }
  return rooms[0]?.id ?? null;
}
