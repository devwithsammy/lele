import type { Device, NetworkInfo, PairingRequestView, Settings, Transfer } from '../types/index';

/** Events pushed by the server over the WebSocket. Clients treat them as hints and refetch on reconnect. */
export type ServerEvent =
  | { type: 'hello'; role: 'host' | 'device'; deviceId: string | null; serverTime: number }
  | { type: 'transfer.updated'; transfer: Transfer }
  | { type: 'transfer.progress'; id: string; bytesTransferred: number; receivedChunks: number; speedBps: number | null }
  | { type: 'transfer.removed'; id: string }
  | { type: 'pairing.request'; request: PairingRequestView }
  | { type: 'pairing.updated'; request: PairingRequestView }
  | { type: 'pairing.session.expired'; sessionId: string }
  | { type: 'device.updated'; device: Device }
  | { type: 'device.removed'; id: string }
  | { type: 'network.changed'; network: NetworkInfo }
  | { type: 'settings.updated'; settings: Settings }
  | { type: 'server.stopping' };

export type ServerEventType = ServerEvent['type'];

export type ClientMessage = { type: 'ping'; at: number };

export function parseServerEvent(raw: string): ServerEvent | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string') {
      return value as ServerEvent;
    }
    return null;
  } catch {
    return null;
  }
}
