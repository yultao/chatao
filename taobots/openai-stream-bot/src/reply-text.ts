/**
 * Reply-text cleanup before posting.
 *
 * A duty may elect silence by replying with exactly `[SILENT]`; the caller
 * suppresses that whole reply. Models sometimes append the token to a real
 * answer instead (Glass Teacher/Enrich did), so a trailing token — with any
 * whitespace before it — is stripped and never shown. A `[SILENT]` in the
 * middle of the text is left alone.
 */
export function stripTrailingSilentToken(text: string): string {
  return text.replace(/(\s*\[SILENT\])+\s*$/i, '');
}
