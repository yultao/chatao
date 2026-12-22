/**
 * Local-dev seed catalog. Public tree ships empty data dirs: rooms, bots,
 * and flows are created through the HTTP API. `CHATAO_SEED=1` still runs
 * the insert-only loader against `seed/data/` (empty by default).
 */
import { loadSeedData, type SeedBotData, type SeedRoomData } from './load-seed-data.js';

export type { SeedBotData, SeedRoomData };

const data = loadSeedData();

export const SEED_DATA = data;

function byKey<T extends { key: string }>(items: T[]): Record<string, T> {
  return Object.fromEntries(items.map((item) => [item.key, item]));
}

export const SEED_USERS = byKey(data.users);
export const SEED_PUBLIC_ROOMS = byKey(data.rooms);
export const SEED_BOTS = byKey(data.bots);
