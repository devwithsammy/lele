import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { PAIRING_CODE_LENGTH } from '@lele/shared';

/** 256-bit random token, base64url. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function randomId(): string {
  return randomUUID().replaceAll('-', '');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Constant-time comparison of two strings of possibly different length. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}

// Crockford base32: no I, L, O, U, so codes are easy to read aloud and type.
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function pairingCode(length = PAIRING_CODE_LENGTH): string {
  const bytes = randomBytes(length);
  let out = '';
  for (const b of bytes) out += CROCKFORD[b & 31];
  return out;
}

/** Accepts lowercase, dashes, spaces, and the usual look-alikes (O→0, I/L→1). */
export function normalizePairingCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

export function formatPairingCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}
