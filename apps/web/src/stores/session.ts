import { create } from 'zustand';
import type { SocketStatus } from '@/services/socket';

const DEVICE_KEY = 'lele.device.v1';

export interface DeviceCredentials {
  token: string;
  deviceId: string;
  deviceName: string;
  pcName: string;
}

export function loadDeviceCredentials(): DeviceCredentials | null {
  try {
    const raw = localStorage.getItem(DEVICE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<DeviceCredentials>;
    return v.token && v.deviceId ? (v as DeviceCredentials) : null;
  } catch {
    return null;
  }
}

export function saveDeviceCredentials(c: DeviceCredentials): void {
  try {
    localStorage.setItem(DEVICE_KEY, JSON.stringify(c));
  } catch {
    /* private mode: the session lasts until the tab closes */
  }
}

export function clearDeviceCredentials(): void {
  try {
    localStorage.removeItem(DEVICE_KEY);
  } catch {
    /* ignore */
  }
}

interface SessionState {
  role: 'host' | 'device' | null;
  token: string | null;
  device: DeviceCredentials | null;
  socket: SocketStatus;
  setHost(token: string): void;
  setDevice(c: DeviceCredentials): void;
  clear(): void;
  setSocket(s: SocketStatus): void;
}

export const useSession = create<SessionState>((set) => ({
  role: null,
  token: null,
  device: null,
  socket: 'connecting',
  setHost: (token) => set({ role: 'host', token, device: null }),
  setDevice: (device) => set({ role: 'device', token: device.token, device }),
  clear: () => set({ role: null, token: null, device: null }),
  setSocket: (socket) => set({ socket }),
}));
