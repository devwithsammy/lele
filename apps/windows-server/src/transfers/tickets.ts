import { DOWNLOAD_TICKET_TTL_MS } from '@lele/shared';
import { randomToken } from '../security/tokens.js';
import type { Clock } from '../utils/clock.js';

interface Ticket {
  transferId: string;
  deviceId: string;
  expiresAt: number;
}

/**
 * Safari's native downloads cannot carry an Authorization header, so the phone trades its bearer token for a
 * short-lived ticket bound to one file and one device, and puts that in the download URL.
 * Valid for several requests within its lifetime so Safari's Range retries keep working.
 */
export class DownloadTickets {
  private readonly tickets = new Map<string, Ticket>();

  constructor(private readonly now: Clock) {}

  issue(transferId: string, deviceId: string): { ticket: string; expiresAt: number } {
    this.sweep();
    const ticket = randomToken(24);
    const expiresAt = this.now() + DOWNLOAD_TICKET_TTL_MS;
    this.tickets.set(ticket, { transferId, deviceId, expiresAt });
    return { ticket, expiresAt };
  }

  check(ticket: string, transferId: string): Ticket | null {
    const t = this.tickets.get(ticket);
    if (!t || t.transferId !== transferId || t.expiresAt <= this.now()) return null;
    return t;
  }

  private sweep(): void {
    const n = this.now();
    for (const [k, v] of this.tickets) if (v.expiresAt <= n) this.tickets.delete(k);
  }
}
