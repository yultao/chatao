/**
 * Room list order and last opened room.
 * Run: npm run test:room-order -w @chatao/client
 */
import assert from 'node:assert/strict';
import type { Room } from '../src/api/types.ts';
import {
  lastRoomStorageKey,
  pickStartupRoomId,
  readLastRoomId,
  sortRooms,
  writeLastRoomId,
  type RoomStorage,
} from '../src/chat/roomOrder.ts';

class MemoryStorage implements RoomStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

function room(id: string, name: string): Room {
  return {
    id,
    name,
    created_by: 'user_1',
    created_at: '2026-01-01T00:00:00.000Z',
  };
}

const unsorted = [
  room('room_c', 'Review'),
  room('room_a', 'devs'),
  room('room_b', 'English'),
  room('room_d', 'Devs'),
];

assert.deepEqual(
  sortRooms(unsorted).map((item) => item.id),
  ['room_a', 'room_d', 'room_b', 'room_c'],
);
assert.deepEqual(
  unsorted.map((item) => item.id),
  ['room_c', 'room_a', 'room_b', 'room_d'],
);

const storage = new MemoryStorage();
assert.equal(readLastRoomId(null, 'user_1'), null);
assert.equal(readLastRoomId(storage, 'user_1'), null);
assert.equal(readLastRoomId(storage, ''), null);

writeLastRoomId(storage, 'user_1', 'room_b');
writeLastRoomId(storage, 'user_2', 'room_c');
assert.equal(readLastRoomId(storage, 'user_1'), 'room_b');
assert.equal(readLastRoomId(storage, 'user_2'), 'room_c');
assert.equal(storage.getItem(lastRoomStorageKey('user_1')), 'room_b');

writeLastRoomId(null, 'user_1', 'room_a');
writeLastRoomId(storage, 'user_1', '');
assert.equal(readLastRoomId(storage, 'user_1'), 'room_b');

const sorted = sortRooms(unsorted);
assert.equal(pickStartupRoomId(sorted, 'room_b'), 'room_b');
assert.equal(pickStartupRoomId(sorted, 'room_missing'), 'room_a');
assert.equal(pickStartupRoomId(sorted, null), 'room_a');
assert.equal(pickStartupRoomId([], 'room_b'), null);

console.log('room order tests ok');
