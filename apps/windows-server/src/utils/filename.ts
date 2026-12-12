import path from 'node:path';
import { LIMITS } from '@lele/shared';

const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;
// Control characters plus characters Windows does not allow in names.
const FORBIDDEN = /[\u0000-\u001f\u007f<>:"/\\|?*]/g;

function truncateUtf8(value: string, maxBytes: number): string {
  const enc = new TextEncoder();
  if (enc.encode(value).byteLength <= maxBytes) return value;
  let out = '';
  for (const ch of value) {
    if (enc.encode(out + ch).byteLength > maxBytes) break;
    out += ch;
  }
  return out;
}

/**
 * Turns an untrusted client-supplied name into a safe single path segment for Windows (and POSIX).
 * The result never contains separators, never is "." or "..", and is never a reserved device name.
 */
export function sanitizeFileName(input: string, fallback = 'file'): string {
  // Only the last segment of anything that looks like a path.
  const lastSegment = input.split(/[/\\]/).pop() ?? '';
  let name = lastSegment.normalize('NFC').replace(FORBIDDEN, '_').trim();
  // Windows silently drops trailing dots and spaces, which would let "a.txt." collide with "a.txt".
  name = name.replace(/[. ]+$/g, '');
  if (name === '' || name === '.' || name === '..') name = fallback;

  let ext = path.extname(name);
  let base = ext ? name.slice(0, -ext.length) : name;
  if (ext.length > 32) {
    base = name;
    ext = '';
  }
  if (RESERVED.test(base) || RESERVED.test(base.split('.')[0] ?? '')) base = `_${base}`;
  const extBytes = new TextEncoder().encode(ext).byteLength;
  base = truncateUtf8(base, LIMITS.maxFileNameBytes - extBytes - 8 /* room for " (999)" */);
  if (base === '') base = fallback;
  return base + ext;
}

/** "photo.jpg", "photo (1).jpg", "photo (2).jpg", ... */
export function* nameCandidates(name: string): Generator<string> {
  yield name;
  const ext = path.extname(name);
  const base = ext ? name.slice(0, -ext.length) : name;
  for (let i = 1; i < 10_000; i++) yield `${base} (${i})${ext}`;
}

/** True when `target` resolves to a path inside `dir` (not equal to it). */
export function isInside(dir: string, target: string): boolean {
  const rel = path.relative(path.resolve(dir), path.resolve(target));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}
