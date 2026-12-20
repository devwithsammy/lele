import type {
  ApiErrorBody,
  CreateTransferInput,
  Device,
  NetworkInfo,
  PairingRequestStatus,
  PairingRequestView,
  PairingSessionView,
  ServerIdentity,
  Settings,
  SettingsPatch,
  Transfer,
  TransferWithChunks,
} from '@lele/shared';
import { POLL_SECRET_HEADER } from '@lele/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let getToken: () => string | null = () => null;
let onUnauthorized: () => void = () => {};

export function configureApi(opts: { token: () => string | null; onUnauthorized?: () => void }): void {
  getToken = opts.token;
  onUnauthorized = opts.onUnauthorized ?? (() => {});
}

export function authToken(): string | null {
  return getToken();
}

export async function request<T>(
  path: string,
  opts: { method?: string; body?: unknown; signal?: AbortSignal; headers?: Record<string, string>; auth?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = { ...opts.headers };
  const token = opts.auth === false ? null : getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
      cache: 'no-store',
    });
  } catch (err) {
    if (opts.signal?.aborted) throw new ApiError(0, 'aborted', 'Aborted');
    throw new ApiError(0, 'network', 'Cannot reach the PC. Check that both devices are on the same network and Lele is running.');
  }
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!res.ok) {
    const err = (data as ApiErrorBody | null)?.error;
    if (res.status === 401 && token) onUnauthorized();
    throw new ApiError(res.status, err?.code ?? 'internal', err?.message ?? res.statusText, err?.details);
  }
  return data as T;
}

export const api = {
  health: () => request<{ ok: boolean; version: string }>('/api/health', { auth: false }),
  identity: () => request<ServerIdentity>('/api/device', { auth: false }),
  hostSession: () => request<{ token: string }>('/api/host/session', { auth: false }),
  network: () => request<NetworkInfo>('/api/network'),
  shutdown: () => request<{ ok: boolean }>('/api/host/shutdown', { method: 'POST', body: {} }),

  createPairing: (address?: string) => request<PairingSessionView>('/api/pairing/create', { method: 'POST', body: address ? { address } : {} }),
  verifyPairing: (body: { sessionId: string; token: string; deviceName: string; platform: string } | { code: string; deviceName: string; platform: string }) =>
    request<{ requestId: string; pollSecret: string; status: PairingRequestStatus }>('/api/pairing/verify', { method: 'POST', body, auth: false }),
  pairingStatus: (requestId: string, pollSecret: string) =>
    request<{ status: PairingRequestStatus; deviceToken?: string; deviceId?: string }>(
      `/api/pairing/status?requestId=${encodeURIComponent(requestId)}`,
      { headers: { [POLL_SECRET_HEADER]: pollSecret }, auth: false },
    ),
  pairingRequests: () => request<PairingRequestView[]>('/api/pairing/requests'),
  approve: (id: string) => request<PairingRequestView>(`/api/pairing/requests/${id}/approve`, { method: 'POST', body: {} }),
  reject: (id: string) => request<PairingRequestView>(`/api/pairing/requests/${id}/reject`, { method: 'POST', body: {} }),

  devices: () => request<Device[]>('/api/devices'),
  me: () => request<Device>('/api/devices/me'),
  forgetMe: () => request<{ ok: boolean }>('/api/devices/me', { method: 'DELETE' }),
  revoke: (id: string) => request<{ ok: boolean }>(`/api/devices/${id}`, { method: 'DELETE' }),

  transfers: () => request<Transfer[]>('/api/transfers?limit=200'),
  transfer: (id: string, signal?: AbortSignal) => request<TransferWithChunks>(`/api/transfers/${id}`, { signal }),
  declare: (input: CreateTransferInput, signal?: AbortSignal) => request<TransferWithChunks>('/api/transfers', { method: 'POST', body: input, signal }),
  complete: (id: string, signal?: AbortSignal) => request<Transfer>(`/api/transfers/${id}/complete`, { method: 'POST', body: {}, signal }),
  cancel: (id: string) => request<Transfer>(`/api/transfers/${id}/cancel`, { method: 'POST', body: {} }),
  reveal: (id: string) => request<{ ok: boolean }>(`/api/transfers/${id}/reveal`, { method: 'POST', body: {} }),
  ticket: (id: string) => request<{ url: string; expiresAt: number }>(`/api/files/${id}/ticket`, { method: 'POST', body: {} }),

  /** Fire-and-forget diagnostic line for the PC's log. Never throws. */
  diag: (event: string, detail?: Record<string, string | number | boolean | null>) =>
    request<{ ok: boolean }>('/api/diag', { method: 'POST', body: { event, detail } }).catch(() => null),

  settings: () => request<Settings>('/api/settings'),
  updateSettings: (patch: SettingsPatch) => request<Settings>('/api/settings', { method: 'PATCH', body: patch }),
};
