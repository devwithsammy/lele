import { create } from 'zustand';
import { FILES_IN_FLIGHT, type Transfer } from '@lele/shared';
import { TransferHttpError, isAbortError, pickSha256, uploadFile, type UploadProgress } from '@lele/shared/client';
import { api } from '@/services/api';
import { browserTransport, fileSource } from '@/services/transport';
import { localId } from '@/lib/ids';

export type UploadStatus = 'queued' | 'uploading' | 'verifying' | 'done' | 'failed' | 'cancelled';

export interface LocalUpload {
  localId: string;
  file: File;
  name: string;
  size: number;
  mimeType: string;
  targetDeviceId: string | null;
  status: UploadStatus;
  transferId: string | null;
  progress: UploadProgress | null;
  result: Transfer | null;
  error: string | null;
  /** Failed because the connection dropped (e.g. Safari was in the background): safe to resume automatically. */
  autoResume: boolean;
  addedAt: number;
  startedAt: number | null;
  completedAt: number | null;
}

interface UploadsState {
  items: LocalUpload[];
  add(files: File[], opts?: { targetDeviceId?: string | null }): void;
  cancel(localId: string): Promise<void>;
  retry(localId: string): void;
  remove(localId: string): void;
  clearFinished(): void;
  /** Resumes uploads that stopped because the connection dropped. */
  resumeInterrupted(): void;
}

// Controllers and the hash function live outside React state.
const controllers = new Map<string, AbortController>();
let sha256: ReturnType<typeof pickSha256> | null = null;

function describe(err: unknown): string {
  if (err instanceof TransferHttpError) {
    if (err.code === 'network') return `${err.message} Tap retry; finished chunks are kept.`;
    return err.message;
  }
  return err instanceof Error ? err.message : 'Upload failed.';
}

export const useUploads = create<UploadsState>((set, get) => {
  const patch = (id: string, p: Partial<LocalUpload>) =>
    set((s) => ({ items: s.items.map((u) => (u.localId === id ? { ...u, ...p } : u)) }));

  const pump = () => {
    const active = get().items.filter((u) => u.status === 'uploading' || u.status === 'verifying').length;
    const next = get().items.filter((u) => u.status === 'queued').slice(0, Math.max(0, FILES_IN_FLIGHT - active));
    for (const u of next) void run(u.localId);
  };

  const run = async (id: string) => {
    const u = get().items.find((x) => x.localId === id);
    if (!u) return;
    sha256 ??= pickSha256();
    const ac = new AbortController();
    controllers.set(id, ac);
    patch(id, { status: 'uploading', error: null, startedAt: u.startedAt ?? Date.now() });
    void api.diag('upload.start', { file: u.name, size: u.size, type: u.mimeType, resume: Boolean(u.transferId) });
    // Heartbeat: if these stop in the PC's log, Safari froze or reloaded the page; if they continue, it is alive.
    let last: UploadProgress | null = null;
    const heartbeat = setInterval(() => {
      void api.diag('upload.heartbeat', {
        file: u.name,
        phase: last?.phase ?? null,
        chunksDone: last?.chunksDone ?? null,
        bytesSent: last?.bytesSent ?? null,
        retries: last?.retries ?? null,
        visible: document.visibilityState,
      });
    }, 10_000);
    try {
      const result = await uploadFile({
        source: fileSource(u.file),
        meta: {
          name: u.name,
          mimeType: u.mimeType,
          lastModified: u.file.lastModified || undefined,
          ...(u.targetDeviceId ? { targetDeviceId: u.targetDeviceId } : {}),
        },
        transport: browserTransport,
        sha256,
        // Let Safari stream each slice straight from the file: no reading or hashing on the phone's main
        // thread (pure-JS SHA-256 ran at ~2 MB/s on an iPhone and stalled uploads). The PC hashes every chunk.
        direct: true,
        // First chunks and every error only, so large files don't flood the PC's log.
        log: (event, detail) => {
          if (event === 'chunk.error' || Number(detail?.index ?? 0) < 6) void api.diag(event, { file: u.name, ...detail });
        },
        transferId: u.transferId,
        signal: ac.signal,
        onDeclared: (t) => patch(id, { transferId: t.id }),
        onProgress: (progress) => {
          last = progress;
          patch(id, { progress, status: progress.phase === 'verifying' ? 'verifying' : 'uploading' });
        },
      });
      patch(id, { status: result.status === 'failed' ? 'failed' : 'done', result, error: result.error, completedAt: Date.now() });
    } catch (err) {
      if (isAbortError(err) || ac.signal.aborted) {
        patch(id, { status: 'cancelled' });
      } else {
        const network = err instanceof TransferHttpError && (err.code === 'network' || err.status >= 500 || err.status === 429);
        patch(id, { status: 'failed', error: describe(err), autoResume: network });
        void api.diag('upload.failed', { file: u.name, message: describe(err) });
      }
    } finally {
      clearInterval(heartbeat);
      controllers.delete(id);
      pump();
    }
  };

  return {
    items: [],
    add(files, opts = {}) {
      const now = Date.now();
      const added: LocalUpload[] = files.map((file) => ({
        localId: localId(),
        file,
        name: file.name || 'file',
        size: file.size,
        mimeType: file.type || 'application/octet-stream',
        targetDeviceId: opts.targetDeviceId ?? null,
        status: 'queued',
        transferId: null,
        progress: null,
        result: null,
        error: null,
        autoResume: false,
        addedAt: now,
        startedAt: null,
        completedAt: null,
      }));
      set((s) => ({ items: [...added, ...s.items] }));
      pump();
    },
    async cancel(id) {
      const u = get().items.find((x) => x.localId === id);
      controllers.get(id)?.abort();
      patch(id, { status: 'cancelled' });
      if (u?.transferId) await api.cancel(u.transferId).catch(() => {});
    },
    retry(id) {
      // Keeps transferId, so the client asks the PC which chunks it has and sends only the rest.
      patch(id, { status: 'queued', error: null, autoResume: false });
      pump();
    },
    resumeInterrupted() {
      for (const u of get().items) if (u.status === 'failed' && u.autoResume) patch(u.localId, { status: 'queued', error: null, autoResume: false });
      pump();
    },
    remove(id) {
      controllers.get(id)?.abort();
      set((s) => ({ items: s.items.filter((u) => u.localId !== id) }));
    },
    clearFinished() {
      set((s) => ({ items: s.items.filter((u) => u.status === 'queued' || u.status === 'uploading' || u.status === 'verifying') }));
    },
  };
});

export function uploadFraction(u: LocalUpload): number {
  if (u.status === 'done') return 1;
  if (!u.progress || u.size === 0) return 0;
  return Math.min(1, u.progress.bytesSent / u.size);
}
