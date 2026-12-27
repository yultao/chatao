/**
 * Human copy for bot-reported runtime params shown in BotDetailDialog.
 * Known keys get a plain meaning; unknown keys stay raw `key: value`.
 * `mode` comes from the bot runtimes: `live` = real model calls,
 * `mock` = canned replies with no model behind them (e.g. CLAUDE_MOCK
 * set or the claude CLI missing).
 */
export function runtimeParamCopy(key: string, value: string | number | boolean): string {
  const raw = `${key}: ${String(value)}`;
  if (key === 'mode' && value === 'live') return `${raw} — real model calls`;
  if (key === 'mode' && value === 'mock') return `${raw} — canned replies, no model calls`;
  if (key === 'stream' && value === true) return `${raw} — reply streams in as generated`;
  if (key === 'stream' && value === false) return `${raw} — reply arrives all at once`;
  if (key === 'timeoutMs' && typeof value === 'number') {
    return `${raw} — turn timeout ${Math.round(value / 1000)}s`;
  }
  return raw;
}
