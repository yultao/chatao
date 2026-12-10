import type { ActorRef } from '@chatao/protocol';
import { createHash } from 'node:crypto';
import { getDb } from '../db/index.js';
import { row, rows } from '../db/sql.js';
import { newId, newToken, nowIso } from '../util/ids.js';

export interface BotRow {
  id: string;
  name: string;
  token_hash: string;
  token_prefix: string;
  avatar_url: string | null;
  description: string | null;
  capabilities_json: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createBot(input: {
  name: string;
  createdBy?: string;
  avatarUrl?: string;
  description?: string;
  capabilities?: string[];
}): { bot: BotRow; token: string } {
  const id = newId('bot');
  const token = `chtb_${newToken(24)}`;
  const tokenHash = hashToken(token);
  const tokenPrefix = token.slice(0, 12);
  const now = nowIso();
  const capabilitiesJson = JSON.stringify(input.capabilities ?? []);

  getDb()
    .prepare(
      `INSERT INTO bots (
         id, name, token_hash, token_prefix, avatar_url, description,
         capabilities_json, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.name.trim(),
      tokenHash,
      tokenPrefix,
      input.avatarUrl ?? null,
      input.description ?? null,
      capabilitiesJson,
      input.createdBy ?? null,
      now,
      now,
    );

  return { bot: getBotById(id)!, token };
}

export function getBotById(id: string): BotRow | undefined {
  return row<BotRow>(getDb().prepare(`SELECT * FROM bots WHERE id = ?`).get(id));
}

export function authenticateBotToken(token: string): BotRow | undefined {
  const tokenHash = hashToken(token);
  return row<BotRow>(
    getDb().prepare(`SELECT * FROM bots WHERE token_hash = ?`).get(tokenHash),
  );
}

export function updateBotProfile(
  botId: string,
  input: {
    name: string;
    avatarUrl?: string;
    description?: string;
    capabilities?: string[];
  },
): BotRow {
  const now = nowIso();
  getDb()
    .prepare(
      `UPDATE bots
       SET name = ?,
           avatar_url = COALESCE(?, avatar_url),
           description = COALESCE(?, description),
           capabilities_json = COALESCE(?, capabilities_json),
           updated_at = ?
       WHERE id = ?`,
    )
    .run(
      input.name.trim(),
      input.avatarUrl ?? null,
      input.description ?? null,
      input.capabilities ? JSON.stringify(input.capabilities) : null,
      now,
      botId,
    );
  return getBotById(botId)!;
}

export function listBots(): BotRow[] {
  return rows<BotRow>(getDb().prepare(`SELECT * FROM bots ORDER BY created_at ASC`).all());
}

export function botToActor(bot: BotRow): ActorRef & { kind: 'bot' } {
  const actor: ActorRef & { kind: 'bot' } = {
    id: bot.id,
    kind: 'bot',
    displayName: bot.name,
  };
  if (bot.avatar_url) actor.avatarUrl = bot.avatar_url;
  return actor;
}

export function botCapabilities(bot: BotRow): string[] {
  try {
    const parsed = JSON.parse(bot.capabilities_json) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}
