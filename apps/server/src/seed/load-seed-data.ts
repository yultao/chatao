/**
 * Seed data loader: the initial catalog lives in editable data files under
 * `seed/data/` (users/*.json, rooms/*.json, bots/*.md, flows/*.json), not in
 * TypeScript. Edit those files to change what a fresh database seeds.
 * Seed is insert-only — editing seed data does NOT change an existing DB;
 * delete the DB (or point CHATAO_DB at a fresh file) to reseed from files.
 *
 * Validation is hand-rolled and strict: every error names the file and
 * field so a bad edit fails boot with a fixable message, not a half-seed.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FlowGraph } from '@chatao/protocol';
import type { UserRole } from '../repos/users.js';

export interface SeedUserData {
  key: string;
  order: number;
  id: string;
  username: string;
  displayName: string;
  password: string;
  role: UserRole;
}

export interface SeedRoomData {
  key: string;
  order: number;
  id: string;
  name: string;
  visibility: 'public' | 'private';
  autoActPolicy: 'always' | 'mention' | 'decide';
  flowId?: string;
  /** Member bot ids, in seed order. */
  members: string[];
}

export interface SeedBotData {
  key: string;
  order: number;
  id: string;
  name: string;
  autoAct: 'always' | 'mention';
  tokenId: string;
  /** Local-dev only. Do not use in production. */
  token: string;
  capabilities: string[];
  /** Duty text: the Markdown body, verbatim. */
  description: string;
}

export interface SeedFlowData {
  id: string;
  name: string;
  graph: FlowGraph;
}

export interface SeedData {
  users: SeedUserData[];
  rooms: SeedRoomData[];
  bots: SeedBotData[];
  flows: SeedFlowData[];
}

function seedDataDir(): string {
  const override = process.env.CHATAO_SEED_DIR?.trim();
  if (override) return override;
  const here = path.dirname(fileURLToPath(import.meta.url));
  // tsx/dev: src/seed/data. Built: dist/seed -> ../../src/seed/data.
  for (const candidate of [
    path.join(here, 'data'),
    path.join(here, '..', '..', 'src', 'seed', 'data'),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `seed data directory not found (looked in ${here}/data); set CHATAO_SEED_DIR`,
  );
}

function fail(file: string, field: string, problem: string): never {
  throw new Error(`seed data ${file}: field "${field}" ${problem}`);
}

function reqString(file: string, obj: Record<string, unknown>, field: string): string {
  const v = obj[field];
  if (typeof v !== 'string' || !v.trim()) fail(file, field, 'must be a non-empty string');
  return v as string;
}

function reqEnum<T extends string>(
  file: string,
  obj: Record<string, unknown>,
  field: string,
  allowed: readonly T[],
): T {
  const v = reqString(file, obj, field);
  if (!allowed.includes(v as T)) {
    fail(file, field, `must be one of ${allowed.join('|')}, got "${v}"`);
  }
  return v as T;
}

function reqOrder(file: string, obj: Record<string, unknown>): number {
  const v = obj['order'];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
    fail(file, 'order', 'must be a positive integer');
  }
  return v as number;
}

function reqStringList(file: string, obj: Record<string, unknown>, field: string): string[] {
  const v = obj[field];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !x.trim())) {
    fail(file, field, 'must be a list of non-empty strings');
  }
  return v as string[];
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`seed data ${file}: invalid JSON (${(err as Error).message})`);
  }
}

function asObject(file: string, value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`seed data ${file}: must be a JSON object`);
  }
  return value as Record<string, unknown>;
}

/** Minimal frontmatter: `key: value`, JSON-quoted strings, `key:` + `  - item` lists. */
function parseBotFile(file: string): SeedBotData {
  const raw = readFileSync(file, 'utf8');
  const match = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) throw new Error(`seed data ${file}: missing --- frontmatter --- block`);
  const fields: Record<string, unknown> = {};
  let listKey: string | null = null;
  for (const line of match[1]!.split('\n')) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && listKey) {
      (fields[listKey] as string[]).push(parseScalar(file, listKey, item[1]!.trim()));
      continue;
    }
    const kv = line.match(/^([A-Za-z]+):\s*(.*)$/);
    if (!kv) throw new Error(`seed data ${file}: bad frontmatter line "${line}"`);
    const key = kv[1]!;
    const value = kv[2]!;
    if (value.trim() === '') {
      fields[key] = [];
      listKey = key;
    } else {
      listKey = null;
      fields[key] = /^\d+$/.test(value.trim())
        ? Number(value.trim())
        : parseScalar(file, key, value.trim());
    }
  }
  const description = match[2]!.replace(/\n+$/, '');
  if (!description.trim()) fail(file, 'body', 'duty text must not be empty');
  return {
    key: reqString(file, fields, 'key'),
    order: reqOrder(file, fields),
    id: reqString(file, fields, 'id'),
    name: reqString(file, fields, 'name'),
    autoAct: reqEnum(file, fields, 'autoAct', ['always', 'mention'] as const),
    tokenId: reqString(file, fields, 'tokenId'),
    token: reqString(file, fields, 'token'),
    capabilities: reqStringList(file, fields, 'capabilities'),
    description,
  };
}

function parseScalar(file: string, field: string, value: string): string {
  if (value.startsWith('"')) {
    try {
      return JSON.parse(value) as string;
    } catch {
      fail(file, field, `bad quoted string ${value}`);
    }
  }
  return value;
}

function checkDuplicates(kind: string, items: { id: string }[], fileOf: (id: string) => string): void {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) {
      throw new Error(`seed data ${fileOf(item.id)}: duplicate ${kind} id "${item.id}"`);
    }
    seen.add(item.id);
  }
}

export function loadSeedData(dir: string = seedDataDir()): SeedData {
  const usersDir = path.join(dir, 'users');
  const users: SeedUserData[] = readdirSync(usersDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      const file = path.join(usersDir, f);
      const o = asObject(file, readJson(file));
      return {
        key: reqString(file, o, 'key'),
        order: reqOrder(file, o),
        id: reqString(file, o, 'id'),
        username: reqString(file, o, 'username'),
        displayName: reqString(file, o, 'displayName'),
        password: reqString(file, o, 'password'),
        role: reqEnum(file, o, 'role', ['admin', 'user'] as const),
      };
    });
  users.sort((a, b) => a.order - b.order);
  checkDuplicates('user', users, (id) => `users/ (${id})`);

  const botsDir = path.join(dir, 'bots');
  const botFiles = readdirSync(botsDir).filter((f) => f.endsWith('.md')).sort();
  const bots = botFiles.map((f) => parseBotFile(path.join(botsDir, f)));
  bots.sort((a, b) => a.order - b.order);
  checkDuplicates('bot', bots, (id) => `bots/ (${id})`);

  const flowsDir = path.join(dir, 'flows');
  const flows: SeedFlowData[] = readdirSync(flowsDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      const file = path.join(flowsDir, f);
      const o = asObject(file, readJson(file));
      const graph = asObject(file, o['graph']);
      if (!Array.isArray(graph['nodes']) || !Array.isArray(graph['edges'])) {
        fail(file, 'graph', 'must have nodes[] and edges[]');
      }
      return {
        id: reqString(file, o, 'id'),
        name: reqString(file, o, 'name'),
        graph: graph as unknown as FlowGraph,
      };
    });
  checkDuplicates('flow', flows, (id) => `flows/ (${id})`);

  const botIds = new Set(bots.map((b) => b.id));
  for (const flow of flows) {
    for (const node of flow.graph.nodes) {
      if (node.kind === 'bot' && !botIds.has(node.id)) {
        throw new Error(
          `seed data flows/${flow.id}: graph node bot id "${node.id}" has no bots/*.md file`,
        );
      }
    }
  }
  const flowIds = new Set(flows.map((f) => f.id));

  const roomsDir = path.join(dir, 'rooms');
  const rooms: SeedRoomData[] = readdirSync(roomsDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      const file = path.join(roomsDir, f);
      const o = asObject(file, readJson(file));
      const room: SeedRoomData = {
        key: reqString(file, o, 'key'),
        order: reqOrder(file, o),
        id: reqString(file, o, 'id'),
        name: reqString(file, o, 'name'),
        visibility: reqEnum(file, o, 'visibility', ['public', 'private'] as const),
        autoActPolicy: reqEnum(file, o, 'autoActPolicy', [
          'always',
          'mention',
          'decide',
        ] as const),
        members: reqStringList(file, o, 'members'),
      };
      if (o['flowId'] !== undefined) {
        room.flowId = reqString(file, o, 'flowId');
        if (!flowIds.has(room.flowId)) {
          fail(file, 'flowId', `"${room.flowId}" has no flows/*.json file`);
        }
      }
      for (const memberId of room.members) {
        if (!botIds.has(memberId)) {
          fail(file, 'members', `bot id "${memberId}" has no bots/*.md file`);
        }
      }
      return room;
    });
  rooms.sort((a, b) => a.order - b.order);
  checkDuplicates('room', rooms, (id) => `rooms/ (${id})`);

  return { users, rooms, bots, flows };
}
