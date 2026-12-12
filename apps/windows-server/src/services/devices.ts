import type { Device } from '@lele/shared';
import type { DeviceRepository, DeviceRow } from '../storage/repositories.js';
import { hashToken, randomId, randomToken } from '../security/tokens.js';
import type { Clock } from '../utils/clock.js';

const TOUCH_WRITE_INTERVAL_MS = 30_000;

export class DeviceService {
  private readonly lastWrite = new Map<string, number>();

  constructor(
    private readonly repo: DeviceRepository,
    private readonly sessionHours: () => number,
    private readonly isOnline: (id: string) => boolean,
    private readonly now: Clock,
  ) {}

  /** Registers an approved device. The plaintext token is returned once and only its hash is stored. */
  create(input: { name: string; platform: string; ip: string }): { device: Device; token: string } {
    const token = randomToken();
    const t = this.now();
    const row: DeviceRow = {
      id: randomId(),
      name: input.name,
      platform: input.platform,
      ip: input.ip,
      token_hash: hashToken(token),
      approved_at: t,
      last_seen_at: t,
      expires_at: t + this.sessionHours() * 3_600_000,
    };
    this.repo.insert(row);
    return { device: this.view(row), token };
  }

  /** Resolves a bearer token. Expired devices are removed on sight. Activity slides the expiry forward. */
  authenticate(token: string, ip: string): DeviceRow | null {
    const row = this.repo.byTokenHash(hashToken(token));
    if (!row) return null;
    const t = this.now();
    if (row.expires_at <= t) {
      this.repo.delete(row.id);
      return null;
    }
    const last = this.lastWrite.get(row.id) ?? 0;
    if (t - last > TOUCH_WRITE_INTERVAL_MS || row.ip !== ip) {
      const expires = t + this.sessionHours() * 3_600_000;
      this.repo.touch(row.id, ip, t, expires);
      this.lastWrite.set(row.id, t);
      return { ...row, ip, last_seen_at: t, expires_at: expires };
    }
    return row;
  }

  get(id: string): Device | null {
    const row = this.repo.byId(id);
    return row ? this.view(row) : null;
  }

  list(): Device[] {
    return this.repo.list().map((r) => this.view(r));
  }

  revoke(id: string): boolean {
    this.lastWrite.delete(id);
    return this.repo.delete(id);
  }

  /** Deletes expired devices and returns their ids. */
  sweep(): string[] {
    const expired = this.repo.expired(this.now());
    for (const d of expired) this.repo.delete(d.id);
    return expired.map((d) => d.id);
  }

  view(row: DeviceRow): Device {
    return {
      id: row.id,
      name: row.name,
      platform: row.platform,
      ip: row.ip,
      online: this.isOnline(row.id),
      approvedAt: row.approved_at,
      lastSeenAt: row.last_seen_at,
      expiresAt: row.expires_at,
    };
  }
}
