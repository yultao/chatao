import type { BotRuntimeIdentity } from './actors.js';

/** Keys that must never appear in reported runtime identity. */
const SECRET_KEY =
  /(?:^|[_-])(api[_-]?key|token|secret|password|passwd|auth|credential|private[_-]?key)(?:$|[_-])/i;

/** Keys that imply local filesystem / binary paths. */
const PATH_KEY = /(?:^|[_-])(path|workdir|work[_-]?dir|cwd|home|bin|executable|file)(?:$|[_-])/i;

const ABS_PATH = /^(?:\/|~\/|[A-Za-z]:[\\/]|file:\/\/)/i;

function isSafeScalar(value: unknown): value is string | number | boolean {
  if (typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') {
    const t = value.trim();
    if (!t || t.length > 200) return false;
    if (ABS_PATH.test(t)) return false;
    return true;
  }
  return false;
}

/** HTTP(S) endpoint the bot calls. Rejects credentials in the URL. */
function isSafeRuntimeUrl(value: string): boolean {
  if (!value || value.length > 200) return false;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  return true;
}

function isSafeKey(key: string): boolean {
  if (!key || key.length > 64) return false;
  if (SECRET_KEY.test(key) || PATH_KEY.test(key)) return false;
  return /^[A-Za-z][A-Za-z0-9_-]*$/.test(key);
}

/**
 * Normalize / sanitize a bot-reported runtime identity.
 * Returns `undefined` when `implementation` is missing or empty after trim.
 * Strips secret-like keys, path-like keys/values, and non-scalar params.
 */
export function sanitizeBotRuntimeIdentity(
  raw: unknown,
): BotRuntimeIdentity | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const implementation =
    typeof obj.implementation === 'string' ? obj.implementation.trim() : '';
  if (!implementation || implementation.length > 64) return undefined;

  const out: BotRuntimeIdentity = { implementation };

  if (typeof obj.model === 'string' && isSafeScalar(obj.model.trim())) {
    out.model = obj.model.trim();
  }
  if (typeof obj.baseUrl === 'string' && isSafeRuntimeUrl(obj.baseUrl.trim())) {
    out.baseUrl = obj.baseUrl.trim();
  }
  if (typeof obj.provider === 'string' && isSafeScalar(obj.provider.trim())) {
    out.provider = obj.provider.trim();
  }

  const paramsIn =
    obj.params && typeof obj.params === 'object' && !Array.isArray(obj.params)
      ? (obj.params as Record<string, unknown>)
      : null;
  if (paramsIn) {
    const params: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(paramsIn)) {
      if (!isSafeKey(key)) continue;
      if (!isSafeScalar(value)) continue;
      if (typeof value === 'string') {
        params[key] = value.trim();
      } else {
        params[key] = value;
      }
    }
    if (Object.keys(params).length) out.params = params;
  }

  return out;
}
