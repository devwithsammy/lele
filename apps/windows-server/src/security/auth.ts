import type { FastifyRequest } from 'fastify';
import { WS_AUTH_PREFIX } from '@lele/shared';
import type { DeviceService } from '../services/devices.js';
import type { DeviceRow } from '../storage/repositories.js';
import { forbidden, unauthorized } from '../utils/errors.js';
import { hostFromHeader, isLoopback, isLoopbackHost, normalizeIp } from './addresses.js';
import { randomToken, safeEqual } from './tokens.js';

export type AuthResult = { role: 'host' } | { role: 'device'; device: DeviceRow };

export function bearer(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  if (!h) return null;
  const m = /^Bearer\s+([A-Za-z0-9_-]{16,128})$/.exec(h);
  return m ? m[1]! : null;
}

/** Browsers cannot set headers on WebSockets; the token rides in Sec-WebSocket-Protocol instead. */
export function wsToken(req: FastifyRequest): string | null {
  const raw = req.headers['sec-websocket-protocol'];
  if (!raw) return null;
  for (const p of String(raw).split(',')) {
    const v = p.trim();
    if (v.startsWith(WS_AUTH_PREFIX)) return v.slice(WS_AUTH_PREFIX.length);
  }
  return null;
}

export class Auth {
  /** Regenerated on every start; only handed to the PC's own browser. */
  readonly hostToken = randomToken();

  constructor(private readonly devices: DeviceService) {}

  /** The host session is only for requests from this PC, addressed to a loopback host name. */
  isLocalHostRequest(req: FastifyRequest): boolean {
    const host = hostFromHeader(req.headers.host);
    return isLoopback(req.ip) && host !== null && isLoopbackHost(host);
  }

  resolve(req: FastifyRequest, token: string | null): AuthResult | null {
    if (!token) return null;
    if (safeEqual(token, this.hostToken)) {
      return this.isLocalHostRequest(req) ? { role: 'host' } : null;
    }
    const device = this.devices.authenticate(token, normalizeIp(req.ip));
    return device ? { role: 'device', device } : null;
  }

  any(req: FastifyRequest): AuthResult {
    const r = this.resolve(req, bearer(req));
    if (!r) throw unauthorized();
    return r;
  }

  host(req: FastifyRequest): void {
    const r = this.any(req);
    if (r.role !== 'host') throw forbidden('Only the PC running Lele can do that.');
  }

  device(req: FastifyRequest): DeviceRow {
    const r = this.any(req);
    if (r.role !== 'device') throw forbidden('This action is for paired phones.');
    return r.device;
  }
}
