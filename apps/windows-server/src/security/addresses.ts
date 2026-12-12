import net from 'node:net';

/** Strips the IPv4-mapped IPv6 prefix and any zone id. */
export function normalizeIp(ip: string): string {
  let v = ip.trim();
  const zone = v.indexOf('%');
  if (zone !== -1) v = v.slice(0, zone);
  if (v.toLowerCase().startsWith('::ffff:') && net.isIPv4(v.slice(7))) v = v.slice(7);
  return v;
}

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function inCidr(ip: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

export function isLoopback(ip: string): boolean {
  const v = normalizeIp(ip);
  if (net.isIPv4(v)) return inCidr(v, '127.0.0.0', 8);
  return v === '::1';
}

const PRIVATE_V4: [string, number][] = [
  ['127.0.0.0', 8],
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['169.254.0.0', 16], // link-local
  ['100.64.0.0', 10], // CGNAT: some hotspots, Tailscale
];

/** Loopback, private, link-local, CGNAT or unique-local. Everything else is treated as the internet. */
export function isPrivateAddress(ip: string): boolean {
  const v = normalizeIp(ip);
  if (net.isIPv4(v)) return PRIVATE_V4.some(([base, bits]) => inCidr(v, base, bits));
  if (net.isIPv6(v)) {
    const lower = v.toLowerCase();
    if (lower === '::1') return true;
    const first = parseInt(lower.split(':')[0] || '0', 16);
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  }
  return false;
}

/** Hostname part of a Host header, without port or brackets. */
export function hostFromHeader(host: string | undefined): string | null {
  if (!host) return null;
  const h = host.trim().toLowerCase();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    return end === -1 ? null : h.slice(1, end);
  }
  const colon = h.lastIndexOf(':');
  return colon === -1 ? h : h.slice(0, colon);
}

export function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

/**
 * Accept only Host headers that cannot come from DNS rebinding: IP literals, localhost, and mDNS *.local names.
 */
export function isAllowedHostHeader(hostname: string | null): boolean {
  if (!hostname) return false;
  if (isLoopbackHost(hostname)) return true;
  if (net.isIP(hostname)) return true;
  return /^[a-z0-9-]{1,63}\.local$/.test(hostname);
}
