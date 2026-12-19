/**
 * Local-dev seed catalog — data lives in editable files under `seed/data/`
 * (users/*.json, rooms/*.json, bots/*.md, flows/*.json), loaded and validated
 * by `load-seed-data.ts`. This module only re-exports the loaded catalog in
 * the keyed shape existing code/tests use.
 *
 * Seed creates initial data only (insert-only): once a row exists, the
 * database owns it and re-seeding never overwrites or deletes it. Editing
 * seed data files does NOT change an existing DB — wipe
 * `apps/server/data/chatao.sqlite` (or use a fresh `CHATAO_DB`) to reseed.
 *
 * Deterministic bot tokens (in bots/*.md frontmatter) are intentionally
 * fixed so README / copy-paste env blocks work without UI provisioning.
 * **Never use these in production** — set `CHATAO_SEED=0` on hosted
 * deployments and mint real tokens via the API/UI.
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

function flowById(id: string) {
  const flow = data.flows.find((f) => f.id === id);
  if (!flow) throw new Error(`seed data: flow "${id}" missing from flows/*.json`);
  return flow;
}

export const SEED_CHAIN_FLOW = flowById('flow_seed_chain');
export const SEED_COLLECT_FLOW = flowById('flow_seed_collect');
export const SEED_CHECK_FLOW = flowById('flow_seed_check');
