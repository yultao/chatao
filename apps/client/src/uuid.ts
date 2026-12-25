/**
 * Browser UUID for client envelope ids and clientMessageId.
 *
 * crypto.randomUUID is a secure-context API. Plain HTTP on a LAN IP is not
 * a secure context, so that method is missing there. crypto.getRandomValues
 * still works in that page.
 */

/** RFC 4122 version 4 UUID. Uses randomUUID when the browser exposes it. */
export function randomUuid(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return uuidV4FromRandomValues();
}

function uuidV4FromRandomValues(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
