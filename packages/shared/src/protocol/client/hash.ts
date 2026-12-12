import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

export type Sha256Fn = (data: Uint8Array) => Promise<string>;

/** Pure-JS SHA-256. Works in insecure contexts (http:// on a LAN IP), where crypto.subtle is missing. */
export const sha256Js: Sha256Fn = async (data) => bytesToHex(sha256(data));

/**
 * Prefers native WebCrypto (available on https:// and localhost) and falls back to the JS implementation.
 * Safari only exposes crypto.subtle in secure contexts.
 */
export function pickSha256(): Sha256Fn {
  type Digest = { digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer> };
  const subtle = (globalThis as { crypto?: { subtle?: Digest } }).crypto?.subtle;
  if (!subtle || (globalThis as { isSecureContext?: boolean }).isSecureContext === false) return sha256Js;
  return async (data) => {
    const digest = await subtle.digest('SHA-256', data);
    return bytesToHex(new Uint8Array(digest));
  };
}
