import type { ServerEvent } from '@lele/shared';
import type { WebSocket } from 'ws';

export type Principal = { role: 'host' } | { role: 'device'; deviceId: string };

interface Connection {
  socket: WebSocket;
  principal: Principal;
  alive: boolean;
  missed: number;
}

/**
 * Fan-out for server events. The host sees everything; a device only sees events addressed to it.
 * Events are hints: clients refetch state after reconnecting, so a dropped event never corrupts state.
 */
export class EventHub {
  private readonly connections = new Set<Connection>();
  private heartbeat: NodeJS.Timeout | null = null;

  constructor(private readonly onDevicePresence: (deviceId: string, online: boolean) => void = () => {}) {}

  start(intervalMs = 15_000): void {
    this.heartbeat = setInterval(() => {
      for (const c of this.connections) {
        if (!c.alive) {
          c.missed++;
          if (c.missed >= 2) {
            c.socket.terminate();
            continue;
          }
        } else {
          c.missed = 0;
        }
        c.alive = false;
        try {
          c.socket.ping();
        } catch {
          c.socket.terminate();
        }
      }
    }, intervalMs);
    this.heartbeat.unref();
  }

  add(socket: WebSocket, principal: Principal): void {
    const conn: Connection = { socket, principal, alive: true, missed: 0 };
    this.connections.add(conn);
    const deviceId = principal.role === 'device' ? principal.deviceId : null;
    const wasOnline = deviceId ? this.isOnline(deviceId, conn) : false;
    socket.on('pong', () => {
      conn.alive = true;
    });
    socket.on('message', (raw) => {
      conn.alive = true;
      // The only client message is a ping; anything else is ignored.
      try {
        const msg = JSON.parse(String(raw)) as { type?: string };
        if (msg.type === 'ping') socket.send(JSON.stringify({ type: 'pong', at: Date.now() }));
      } catch {
        /* ignore */
      }
    });
    const cleanup = () => {
      if (!this.connections.delete(conn)) return;
      if (deviceId && !this.isOnline(deviceId)) this.onDevicePresence(deviceId, false);
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
    this.sendTo(conn, {
      type: 'hello',
      role: principal.role,
      deviceId,
      serverTime: Date.now(),
    });
    if (deviceId && !wasOnline) this.onDevicePresence(deviceId, true);
  }

  isOnline(deviceId: string, except?: Connection): boolean {
    for (const c of this.connections) {
      if (c !== except && c.principal.role === 'device' && c.principal.deviceId === deviceId) return true;
    }
    return false;
  }

  toHost(event: ServerEvent): void {
    for (const c of this.connections) if (c.principal.role === 'host') this.sendTo(c, event);
  }

  toDevice(deviceId: string, event: ServerEvent): void {
    for (const c of this.connections) {
      if (c.principal.role === 'device' && c.principal.deviceId === deviceId) this.sendTo(c, event);
    }
  }

  toAll(event: ServerEvent): void {
    for (const c of this.connections) this.sendTo(c, event);
  }

  disconnectDevice(deviceId: string): void {
    for (const c of this.connections) {
      if (c.principal.role === 'device' && c.principal.deviceId === deviceId) c.socket.close(4001, 'revoked');
    }
  }

  closeAll(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const c of this.connections) c.socket.close(1001, 'server stopping');
    this.connections.clear();
  }

  get size(): number {
    return this.connections.size;
  }

  private sendTo(conn: Connection, event: ServerEvent): void {
    if (conn.socket.readyState !== conn.socket.OPEN) return;
    conn.socket.send(JSON.stringify(event));
  }
}
