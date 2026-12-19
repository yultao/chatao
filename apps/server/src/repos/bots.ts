import type { ActorAutoAct, ActorRef, BotRuntimeIdentity } from '@chatao/protocol';
import { parseAutoActMode, sanitizeBotRuntimeIdentity } from '@chatao/protocol';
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
  role: string | null;
  description: string | null;
  capabilities_json: string;
  /** Bot auto-act preference (mention|always). Room policy can override it. */
  auto_act: string;
  /** Safe runtime identity JSON from bot.register (or null). */
  runtime_json: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BotTokenRow {
  id: string;
  bot_id: string;
  token_hash: string;
  token_prefix: string;
  label: string | null;
  created_at: string;
  revoked_at: string | null;
}

export interface PublicBotToken {
  id: string;
  botId: string;
  tokenPrefix: string;
  label: string | null;
  createdAt: string;
  revokedAt: string | null;
  active: boolean;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function mintRawToken(): { token: string; tokenHash: string; tokenPrefix: string } {
  const token = `chtb_${newToken(24)}`;
  return {
    token,
    tokenHash: hashToken(token),
    tokenPrefix: token.slice(0, 12),
  };
}

export function tokenToPublic(t: BotTokenRow): PublicBotToken {
  return {
    id: t.id,
    botId: t.bot_id,
    tokenPrefix: t.token_prefix,
    label: t.label,
    createdAt: t.created_at,
    revokedAt: t.revoked_at,
    active: t.revoked_at == null,
  };
}

/**
 * Add discovery columns introduced after the initial bots table.
 * Safe to call on every startup (SQLite ALTER is additive).
 */
export function migrateBotDiscoveryColumns(): void {
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(bots)`).all());
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('role')) {
    getDb().exec(`ALTER TABLE bots ADD COLUMN role TEXT`);
  }
}

/**
 * Add runtime identity column for bot.register reports.
 * Safe to call on every startup (SQLite ALTER is additive).
 */
export function migrateBotRuntimeColumn(): void {
  const cols = rows<{ name: string }>(getDb().prepare(`PRAGMA table_info(bots)`).all());
  if (cols.some((c) => c.name === 'runtime_json')) return;
  getDb().exec(`ALTER TABLE bots ADD COLUMN runtime_json TEXT`);
}

/**
 * Ensure every legacy bot that only has bots.token_hash gets a bot_tokens row.
 * Safe to call on every startup.
 */
export function migrateLegacyBotTokens(): void {
  const bots = listBots();
  const insert = getDb().prepare(
    `INSERT OR IGNORE INTO bot_tokens (
       id, bot_id, token_hash, token_prefix, label, created_at, revoked_at
     ) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
  );
  for (const bot of bots) {
    const existing = row<{ c: number }>(
      getDb()
        .prepare(`SELECT COUNT(*) AS c FROM bot_tokens WHERE bot_id = ?`)
        .get(bot.id),
    );
    if ((existing?.c ?? 0) > 0) continue;
    if (!bot.token_hash) continue;
    insert.run(
      newId('tok'),
      bot.id,
      bot.token_hash,
      bot.token_prefix || 'chtb_legacy',
      'legacy',
      bot.created_at,
    );
  }
}

/** `always` | `mention` only. Bot-level `decide` and anything else is rejected. */
export function parseBotAutoAct(
  value: unknown,
): ActorAutoAct | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim().toLowerCase();
  if (v === 'always' || v === 'mention') return v;
  return undefined;
}

export function parseCapabilityList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const caps = value.map((item) => String(item).trim()).filter(Boolean);
  if (!caps.length) return undefined;
  return caps;
}

export function createBot(input: {
  name: string;
  createdBy?: string;
  avatarUrl?: string;
  role?: string;
  description?: string;
  capabilities?: string[];
  /** Reply policy. Omitted → mention. */
  autoAct?: ActorAutoAct;
  tokenLabel?: string;
}): { bot: BotRow; token: string; tokenMeta: PublicBotToken } {
  const id = newId('bot');
  const minted = mintRawToken();
  const now = nowIso();
  const capabilitiesJson = JSON.stringify(input.capabilities ?? []);
  const db = getDb();

  db.prepare(
    `INSERT INTO bots (
       id, name, token_hash, token_prefix, avatar_url, role, description,
       capabilities_json, auto_act, created_by, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.name.trim(),
    minted.tokenHash,
    minted.tokenPrefix,
    input.avatarUrl ?? null,
    input.role?.trim() || null,
    input.description ?? null,
    capabilitiesJson,
    input.autoAct ?? 'mention',
    input.createdBy ?? null,
    now,
    now,
  );

  const tokenId = newId('tok');
  db.prepare(
    `INSERT INTO bot_tokens (
       id, bot_id, token_hash, token_prefix, label, created_at, revoked_at
     ) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
  ).run(
    tokenId,
    id,
    minted.tokenHash,
    minted.tokenPrefix,
    input.tokenLabel ?? 'default',
    now,
  );

  const tokenRow = getBotTokenById(tokenId)!;
  return { bot: getBotById(id)!, token: minted.token, tokenMeta: tokenToPublic(tokenRow) };
}

export function createBotToken(
  botId: string,
  input?: { label?: string },
): { token: string; tokenMeta: PublicBotToken } {
  if (!getBotById(botId)) {
    throw new Error('bot_not_found');
  }
  const minted = mintRawToken();
  const now = nowIso();
  const tokenId = newId('tok');
  getDb()
    .prepare(
      `INSERT INTO bot_tokens (
         id, bot_id, token_hash, token_prefix, label, created_at, revoked_at
       ) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    )
    .run(tokenId, botId, minted.tokenHash, minted.tokenPrefix, input?.label ?? null, now);

  // Keep bots.token_hash pointing at the newest active token for legacy readers.
  getDb()
    .prepare(
      `UPDATE bots SET token_hash = ?, token_prefix = ?, updated_at = ? WHERE id = ?`,
    )
    .run(minted.tokenHash, minted.tokenPrefix, now, botId);

  return { token: minted.token, tokenMeta: tokenToPublic(getBotTokenById(tokenId)!) };
}

export function listBotTokens(botId: string, opts?: { includeRevoked?: boolean }): BotTokenRow[] {
  if (opts?.includeRevoked) {
    return rows<BotTokenRow>(
      getDb()
        .prepare(
          `SELECT * FROM bot_tokens WHERE bot_id = ? ORDER BY created_at DESC`,
        )
        .all(botId),
    );
  }
  return rows<BotTokenRow>(
    getDb()
      .prepare(
        `SELECT * FROM bot_tokens
         WHERE bot_id = ? AND revoked_at IS NULL
         ORDER BY created_at DESC`,
      )
      .all(botId),
  );
}

export function getBotTokenById(tokenId: string): BotTokenRow | undefined {
  return row<BotTokenRow>(
    getDb().prepare(`SELECT * FROM bot_tokens WHERE id = ?`).get(tokenId),
  );
}

export function revokeBotToken(tokenId: string): BotTokenRow | undefined {
  const existing = getBotTokenById(tokenId);
  if (!existing) return undefined;
  if (existing.revoked_at) return existing;
  const now = nowIso();
  getDb()
    .prepare(`UPDATE bot_tokens SET revoked_at = ? WHERE id = ?`)
    .run(now, tokenId);
  return getBotTokenById(tokenId);
}

export function getBotById(id: string): BotRow | undefined {
  return row<BotRow>(getDb().prepare(`SELECT * FROM bots WHERE id = ?`).get(id));
}

export function authenticateBotToken(token: string): BotRow | undefined {
  const tokenHash = hashToken(token);
  const tokenRow = row<BotTokenRow>(
    getDb()
      .prepare(
        `SELECT * FROM bot_tokens WHERE token_hash = ? AND revoked_at IS NULL`,
      )
      .get(tokenHash),
  );
  if (!tokenRow) return undefined;
  return getBotById(tokenRow.bot_id);
}

export function updateBotProfile(
  botId: string,
  input: {
    /** Omit to keep the stored name (e.g. bot.register). */
    name?: string;
    avatarUrl?: string;
    role?: string;
    description?: string;
    capabilities?: string[];
    autoAct?: ActorAutoAct;
    /** Bot-reported runtime identity (sanitized). Omit to leave unchanged. */
    runtime?: BotRuntimeIdentity;
  },
): BotRow {
  const now = nowIso();
  const autoAct =
    input.autoAct !== undefined ? parseAutoActMode(input.autoAct) : undefined;
  const runtime =
    input.runtime !== undefined ? sanitizeBotRuntimeIdentity(input.runtime) : undefined;
  getDb()
    .prepare(
      `UPDATE bots
       SET name = COALESCE(?, name),
           avatar_url = COALESCE(?, avatar_url),
           role = COALESCE(?, role),
           description = COALESCE(?, description),
           capabilities_json = COALESCE(?, capabilities_json),
           auto_act = COALESCE(?, auto_act),
           runtime_json = COALESCE(?, runtime_json),
           updated_at = ?
       WHERE id = ?`,
    )
    .run(
      input.name?.trim() || null,
      input.avatarUrl ?? null,
      input.role !== undefined ? input.role.trim() || null : null,
      input.description ?? null,
      input.capabilities ? JSON.stringify(input.capabilities) : null,
      autoAct ?? null,
      runtime ? JSON.stringify(runtime) : null,
      now,
      botId,
    );

  // Keep durable membership display names in sync with the bot's public name.
  if (input.name?.trim()) {
    getDb()
      .prepare(
        `UPDATE room_members SET display_name = ? WHERE actor_id = ? AND actor_kind = 'bot'`,
      )
      .run(input.name.trim(), botId);
  }

  return getBotById(botId)!;
}

/** Revoke every active token for a bot (used before delete / emergency lockout). */
export function revokeAllBotTokens(botId: string): number {
  const now = nowIso();
  const result = getDb()
    .prepare(
      `UPDATE bot_tokens SET revoked_at = ? WHERE bot_id = ? AND revoked_at IS NULL`,
    )
    .run(now, botId);
  return Number(result.changes ?? 0);
}

/**
 * Delete a bot: revoke tokens, drop room memberships, then delete the row.
 * FK cascades remove bot_tokens and bot_sessions. Callers should disconnect live WS.
 */
export function deleteBot(botId: string): boolean {
  const existing = getBotById(botId);
  if (!existing) return false;
  const db = getDb();
  db.exec('BEGIN');
  try {
    revokeAllBotTokens(botId);
    db.prepare(
      `DELETE FROM room_members WHERE actor_id = ? AND actor_kind = 'bot'`,
    ).run(botId);
    db.prepare(`DELETE FROM bots WHERE id = ?`).run(botId);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
  return true;
}

export function listBots(): BotRow[] {
  return rows<BotRow>(getDb().prepare(`SELECT * FROM bots ORDER BY created_at ASC`).all());
}

export function botAutoAct(bot: BotRow): ActorAutoAct {
  return parseAutoActMode(bot.auto_act);
}

export function botToActor(bot: BotRow): ActorRef & { kind: 'bot' } {
  const actor: ActorRef & { kind: 'bot' } = {
    id: bot.id,
    kind: 'bot',
    displayName: bot.name,
    autoAct: botAutoAct(bot),
  };
  if (bot.avatar_url) actor.avatarUrl = bot.avatar_url;
  if (bot.role) actor.role = bot.role;
  if (bot.description) actor.description = bot.description;
  const caps = botCapabilities(bot);
  if (caps.length) actor.capabilities = caps;
  const runtime = botRuntime(bot);
  if (runtime) actor.runtime = runtime;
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

/** Parse + sanitize persisted runtime identity from the bot row. */
export function botRuntime(bot: BotRow): BotRuntimeIdentity | undefined {
  if (!bot.runtime_json) return undefined;
  try {
    return sanitizeBotRuntimeIdentity(JSON.parse(bot.runtime_json) as unknown);
  } catch {
    return undefined;
  }
}

/** True when the user owns the bot (created_by) — required for token admin. */
export function userOwnsBot(bot: BotRow, userId: string): boolean {
  return bot.created_by === userId;
}
