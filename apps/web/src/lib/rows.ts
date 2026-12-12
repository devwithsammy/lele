import { etaSeconds, type Transfer } from '@lele/shared';
import type { LocalUpload } from '@/stores/uploads';

export type RowTone = 'active' | 'ok' | 'bad' | 'muted' | 'waiting';

/** One line in the transfer manager, built from a local upload, a server transfer, or both. */
export interface TransferRowModel {
  key: string;
  localId: string | null;
  transferId: string | null;
  name: string;
  mimeType: string;
  size: number;
  /** toPc: phone -> PC. toPhone: PC -> phone. */
  direction: 'toPc' | 'toPhone';
  deviceName: string;
  statusLabel: string;
  tone: RowTone;
  fraction: number;
  bytes: number;
  speedBps: number | null;
  eta: number | null;
  startedAt: number | null;
  completedAt: number | null;
  error: string | null;
  sha256: string | null;
  savedPath: string | null;
  resumedChunks: number;
  retries: number;
  active: boolean;
  canCancel: boolean;
  canRetry: boolean;
  canReveal: boolean;
  canSave: boolean;
}

const STALL_MS = 20_000;

export function fromLocal(u: LocalUpload, perspective: 'host' | 'device', server?: Transfer): TransferRowModel {
  const p = u.progress;
  const bytes = u.status === 'done' ? u.size : (p?.bytesSent ?? 0);
  const direction = u.targetDeviceId ? 'toPhone' : 'toPc';
  const labels: Record<LocalUpload['status'], string> = {
    queued: 'Queued',
    uploading: p?.phase === 'declaring' ? 'Preparing' : direction === 'toPhone' ? 'Uploading to Lele' : 'Sending',
    verifying: 'Verifying on the PC',
    done: direction === 'toPhone' ? (server?.status === 'completed' ? 'Saved on phone' : 'Waiting for the phone to save it') : 'Saved on the PC',
    failed: 'Failed',
    cancelled: 'Cancelled',
  };
  const active = u.status === 'queued' || u.status === 'uploading' || u.status === 'verifying';
  return {
    key: u.localId,
    localId: u.localId,
    transferId: u.transferId,
    name: u.result?.name ?? u.name,
    mimeType: u.mimeType,
    size: u.size,
    direction,
    deviceName: server?.deviceName ?? '',
    statusLabel: labels[u.status],
    tone: u.status === 'done' ? 'ok' : u.status === 'failed' ? 'bad' : u.status === 'cancelled' ? 'muted' : u.status === 'queued' ? 'waiting' : 'active',
    fraction: u.size === 0 ? (u.status === 'done' ? 1 : 0) : bytes / u.size,
    bytes,
    speedBps: u.status === 'uploading' ? (p?.speedBps ?? null) : null,
    eta: u.status === 'uploading' ? (p?.etaSeconds ?? null) : null,
    startedAt: u.startedAt,
    completedAt: u.completedAt,
    error: u.error,
    sha256: u.result?.sha256 ?? null,
    savedPath: perspective === 'host' ? (server?.savedPath ?? u.result?.savedPath ?? null) : null,
    resumedChunks: p?.resumedChunks ?? 0,
    retries: p?.retries ?? 0,
    active,
    canCancel: active,
    canRetry: u.status === 'failed',
    canReveal: false,
    canSave: false,
  };
}

export function fromServer(t: Transfer, perspective: 'host' | 'device', now = Date.now()): TransferRowModel {
  const toPc = t.direction === 'phone_to_pc';
  const stalled = (t.status === 'uploading' || t.status === 'pending') && now - t.updatedAt > STALL_MS;
  let label: string;
  let tone: RowTone = 'active';
  switch (t.status) {
    case 'pending':
      label = stalled ? 'Waiting for the phone' : 'Starting';
      tone = 'waiting';
      break;
    case 'uploading':
      if (stalled) {
        label = perspective === 'device' ? 'Interrupted. Select the file again to resume' : 'Paused. Waiting for the phone';
        tone = 'waiting';
      } else label = toPc ? (perspective === 'host' ? 'Receiving' : 'Sending') : 'Uploading to Lele';
      break;
    case 'verifying':
      label = 'Verifying';
      break;
    case 'ready':
      label = perspective === 'device' ? 'Ready to save' : 'Waiting for the phone to save it';
      tone = 'waiting';
      break;
    case 'downloading':
      label = perspective === 'device' ? 'Saving' : 'Phone is downloading';
      break;
    case 'completed':
      label = toPc ? 'Saved on the PC' : 'Saved on the phone';
      tone = 'ok';
      break;
    case 'failed':
      label = 'Failed';
      tone = 'bad';
      break;
    case 'cancelled':
      label = 'Cancelled';
      tone = 'muted';
      break;
    case 'expired':
      label = 'Expired';
      tone = 'muted';
      break;
  }
  const bytes = t.status === 'completed' ? t.size : t.status === 'ready' ? (toPc ? t.size : 0) : t.bytesTransferred;
  const active = ['pending', 'uploading', 'verifying', 'downloading'].includes(t.status) && !stalled;
  const live = t.status === 'uploading' || t.status === 'downloading';
  return {
    key: t.id,
    localId: null,
    transferId: t.id,
    name: t.name,
    mimeType: t.mimeType,
    size: t.size,
    direction: toPc ? 'toPc' : 'toPhone',
    deviceName: t.deviceName,
    statusLabel: label,
    tone,
    fraction: t.size === 0 ? (t.status === 'completed' ? 1 : 0) : Math.min(1, bytes / t.size),
    bytes,
    speedBps: live && !stalled ? t.speedBps : null,
    eta: live && !stalled ? etaSeconds(t.size - bytes, t.speedBps) : null,
    startedAt: t.startedAt,
    completedAt: t.completedAt,
    error: t.error,
    sha256: t.sha256,
    savedPath: t.savedPath ?? null,
    resumedChunks: 0,
    retries: 0,
    active,
    canCancel: ['pending', 'uploading', 'ready', 'downloading'].includes(t.status) && (perspective === 'host' || toPc),
    canRetry: false,
    canReveal: perspective === 'host' && toPc && t.status === 'completed' && !!t.savedPath,
    canSave: perspective === 'device' && !toPc && ['ready', 'completed', 'downloading'].includes(t.status),
  };
}

/**
 * Local uploads take precedence (they carry client-measured progress and the File for retry); server
 * transfers fill in everything else, including incoming transfers and history from earlier sessions.
 */
export function buildRows(local: LocalUpload[], server: Transfer[] | undefined, perspective: 'host' | 'device'): TransferRowModel[] {
  const byId = new Map((server ?? []).map((t) => [t.id, t]));
  const rows: TransferRowModel[] = [];
  const covered = new Set<string>();
  for (const u of local) {
    const s = u.transferId ? byId.get(u.transferId) : undefined;
    // A finished PC -> phone upload continues its life on the server (ready, downloading, saved).
    if (s && u.status === 'done' && s.direction === 'pc_to_phone') continue;
    rows.push(fromLocal(u, perspective, s));
    if (u.transferId) covered.add(u.transferId);
  }
  for (const t of server ?? []) if (!covered.has(t.id)) rows.push(fromServer(t, perspective));
  return rows;
}
