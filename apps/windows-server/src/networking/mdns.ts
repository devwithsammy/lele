import os from 'node:os';
import { Bonjour } from 'bonjour-service';
import type { FastifyBaseLogger } from 'fastify';

/** "DESKTOP-AB12CD" -> "desktop-ab12cd.local" */
export function mdnsHostname(hostname = os.hostname()): string {
  const label = hostname.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 63) || 'lele-pc';
  return `${label}.local`;
}

/**
 * Advertises Lele over mDNS/Bonjour (_lele._tcp and _http._tcp). Optional: failures (port 5353 taken,
 * multicast blocked) are logged and ignored. Safari cannot browse these services; QR pairing stays primary.
 */
export class MdnsAdvertiser {
  private bonjour: Bonjour | null = null;
  private active = false;

  constructor(
    private readonly log: FastifyBaseLogger,
    private readonly port: number,
  ) {}

  get hostname(): string | null {
    return this.active ? mdnsHostname() : null;
  }

  start(displayName: string): void {
    this.stop();
    try {
      const host = mdnsHostname();
      const bonjour = new Bonjour({}, (err: Error) => {
        this.log.warn({ err: err.message }, 'mDNS advertising unavailable; QR pairing still works');
        this.active = false;
      });
      const name = `Lele on ${displayName}`.slice(0, 63);
      const txt = { path: '/connect/', proto: '1' };
      bonjour.publish({ name, type: 'lele', port: this.port, host, txt, disableIPv6: true });
      bonjour.publish({ name, type: 'http', port: this.port, host, txt, disableIPv6: true });
      this.bonjour = bonjour;
      this.active = true;
      this.log.info({ host, name }, 'advertising over mDNS');
    } catch (err) {
      this.log.warn({ err: (err as Error).message }, 'mDNS advertising failed to start');
      this.active = false;
    }
  }

  stop(): Promise<void> {
    const b = this.bonjour;
    this.bonjour = null;
    this.active = false;
    if (!b) return Promise.resolve();
    return new Promise((resolve) => {
      try {
        b.unpublishAll(() => {
          b.destroy();
          resolve();
        });
        setTimeout(resolve, 1000).unref();
      } catch {
        resolve();
      }
    });
  }
}
