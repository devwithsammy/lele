import QRCode from 'qrcode';
import {
  PAIRING_TTL_MS,
  type PairingRequestStatus,
  type PairingRequestView,
  type PairingSessionView,
  type VerifyPairingInput,
  type Device,
} from '@lele/shared';
import { AppError, notFound } from '../utils/errors.js';
import type { Clock } from '../utils/clock.js';
import { formatPairingCode, hashToken, normalizePairingCode, pairingCode, randomId, randomToken, safeEqual } from '../security/tokens.js';
import type { DeviceService } from './devices.js';

const REQUEST_TTL_MS = 10 * 60 * 1000;

interface Session {
  id: string;
  tokenHash: string;
  code: string;
  address: string;
  expiresAt: number;
  used: boolean;
}

interface Request {
  id: string;
  pollSecretHash: string;
  deviceName: string;
  platform: string;
  ip: string;
  status: PairingRequestStatus;
  createdAt: number;
  expiresAt: number;
  /** Held only between approval and the phone's next status poll. */
  pendingToken: string | null;
  deviceId: string | null;
}

export interface PairingEvents {
  request(view: PairingRequestView): void;
  updated(view: PairingRequestView): void;
  sessionExpired(sessionId: string): void;
  deviceCreated(device: Device): void;
}

const invalid = () => new AppError(401, 'pairing_invalid', 'That pairing code is not valid. Scan the QR code again.');
const expired = () => new AppError(410, 'pairing_expired', 'That pairing code has expired or was already used. Create a new one on the PC.');

/**
 * Pairing: the host creates a short-lived single-use session (QR token + typed code), a phone presents it,
 * the host approves, and the phone collects a device token exactly once.
 * Sessions and requests live in memory: a restart invalidates them, which is the safe outcome.
 */
export class PairingService {
  private readonly sessions = new Map<string, Session>();
  private readonly requests = new Map<string, Request>();

  constructor(
    private readonly devices: DeviceService,
    private readonly requireApproval: () => boolean,
    private readonly events: PairingEvents,
    private readonly now: Clock,
  ) {}

  async create(opts: { address: string; port: number; protocol: 'http' | 'https' }): Promise<PairingSessionView> {
    // One live session at a time: a fresh QR invalidates the previous one.
    for (const s of this.sessions.values()) this.expireSession(s);
    const token = randomToken();
    const session: Session = {
      id: randomId(),
      tokenHash: hashToken(token),
      code: pairingCode(),
      address: opts.address,
      expiresAt: this.now() + PAIRING_TTL_MS,
      used: false,
    };
    this.sessions.set(session.id, session);
    const host = opts.address.includes(':') ? `[${opts.address}]` : opts.address;
    const origin = `${opts.protocol}://${host}:${opts.port}`;
    // The token travels in the fragment, which browsers never send to the server.
    const connectUrl = `${origin}/connect/#s=${session.id}&t=${token}`;
    const qrSvg = await QRCode.toString(connectUrl, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 });
    return {
      id: session.id,
      token,
      code: formatPairingCode(session.code),
      address: opts.address,
      connectUrl,
      manualUrl: origin,
      qrSvg,
      expiresAt: session.expiresAt,
    };
  }

  /** Expires sessions bound to addresses that no longer exist on this PC. */
  expireSessionsNotIn(addresses: Set<string>): void {
    for (const s of this.sessions.values()) if (!addresses.has(s.address)) this.expireSession(s);
  }

  verify(input: VerifyPairingInput, ip: string): { requestId: string; pollSecret: string; status: PairingRequestStatus } {
    this.sweep();
    const session = this.findSession(input);
    session.used = true;
    this.sessions.delete(session.id);
    this.events.sessionExpired(session.id);

    const pollSecret = randomToken();
    const t = this.now();
    const req: Request = {
      id: randomId(),
      pollSecretHash: hashToken(pollSecret),
      deviceName: input.deviceName,
      platform: input.platform,
      ip,
      status: 'pending',
      createdAt: t,
      expiresAt: t + REQUEST_TTL_MS,
      pendingToken: null,
      deviceId: null,
    };
    this.requests.set(req.id, req);
    this.events.request(this.view(req));
    if (!this.requireApproval()) this.approve(req.id);
    return { requestId: req.id, pollSecret, status: req.status };
  }

  status(requestId: string, pollSecret: string): { status: PairingRequestStatus; deviceToken?: string; deviceId?: string } {
    this.sweep();
    const req = this.requests.get(requestId);
    if (!req || !safeEqual(hashToken(pollSecret), req.pollSecretHash)) throw notFound('Unknown pairing request.');
    if (req.status === 'approved' && req.pendingToken) {
      const deviceToken = req.pendingToken;
      req.pendingToken = null;
      // Delivered: nothing left to poll for.
      this.requests.delete(req.id);
      return { status: 'approved', deviceToken, deviceId: req.deviceId ?? undefined };
    }
    return { status: req.status };
  }

  approve(requestId: string): PairingRequestView {
    const req = this.pending(requestId);
    const { device, token } = this.devices.create({ name: req.deviceName, platform: req.platform, ip: req.ip });
    req.status = 'approved';
    req.pendingToken = token;
    req.deviceId = device.id;
    const view = this.view(req);
    this.events.deviceCreated(device);
    this.events.updated(view);
    return view;
  }

  reject(requestId: string): PairingRequestView {
    const req = this.pending(requestId);
    req.status = 'rejected';
    const view = this.view(req);
    this.events.updated(view);
    return view;
  }

  pendingRequests(): PairingRequestView[] {
    this.sweep();
    return [...this.requests.values()].filter((r) => r.status === 'pending').map((r) => this.view(r));
  }

  sweep(): void {
    const t = this.now();
    for (const s of this.sessions.values()) if (s.expiresAt <= t) this.expireSession(s);
    for (const r of this.requests.values()) {
      if (r.expiresAt > t) continue;
      if (r.status === 'pending') {
        r.status = 'expired';
        this.events.updated(this.view(r));
      }
      this.requests.delete(r.id);
    }
  }

  private findSession(input: VerifyPairingInput): Session {
    const t = this.now();
    if ('sessionId' in input) {
      const s = this.sessions.get(input.sessionId);
      if (!s) throw expired();
      if (!safeEqual(hashToken(input.token), s.tokenHash)) throw invalid();
      if (s.used || s.expiresAt <= t) throw expired();
      return s;
    }
    const code = normalizePairingCode(input.code);
    for (const s of this.sessions.values()) {
      if (safeEqual(code, s.code)) {
        if (s.used || s.expiresAt <= t) throw expired();
        return s;
      }
    }
    throw invalid();
  }

  private pending(requestId: string): Request {
    this.sweep();
    const req = this.requests.get(requestId);
    if (!req) throw notFound('That request has expired.');
    if (req.status !== 'pending') throw new AppError(409, 'conflict', `Request already ${req.status}.`);
    return req;
  }

  private expireSession(s: Session): void {
    this.sessions.delete(s.id);
    this.events.sessionExpired(s.id);
  }

  private view(r: Request): PairingRequestView {
    return {
      id: r.id,
      deviceName: r.deviceName,
      platform: r.platform,
      ip: r.ip,
      status: r.status,
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
    };
  }
}
