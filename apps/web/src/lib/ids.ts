/** crypto.randomUUID is missing on http:// LAN origins (insecure context); getRandomValues works everywhere. */
export function localId(): string {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
