import { CHUNKS_IN_FLIGHT } from '../../constants/index';
import type { CreateTransferInput } from '../../schemas/index';
import type { Transfer, TransferWithChunks } from '../../types/index';
import { chunkRange, missingChunks } from '../chunks';
import { SpeedMeter, etaSeconds } from '../speed';
import { TransferHttpError, isAbortError } from './errors';
import type { Sha256Fn } from './hash';

/** Anything that can hand out byte ranges: a browser File, a Node file handle, a test buffer. */
export interface ChunkSource {
  readonly size: number;
  /** `attempt` counts retries of this chunk (0 first), so a source can switch to a fallback reader. */
  read(start: number, end: number, attempt?: number): Promise<Uint8Array>;
  /**
   * Optional: a payload for bytes [start, end) that the transport can send without this process reading it,
   * such as a browser Blob slice (the browser streams it from disk). Used by `direct` uploads.
   */
  body?(start: number, end: number): unknown;
}

export interface SendChunkBodyArgs {
  id: string;
  index: number;
  /** Whatever `ChunkSource.body` returned. */
  body: unknown;
  size: number;
  /** Retries of this chunk so far (0 first), so a transport can switch method on retries. */
  attempt: number;
  onProgress: (loaded: number) => void;
  signal: AbortSignal;
}

export interface SendChunkArgs {
  id: string;
  index: number;
  data: Uint8Array;
  sha256: string;
  /** Bytes of this chunk sent so far. Transports without upload progress may call it once at the end. */
  onProgress: (loaded: number) => void;
  signal: AbortSignal;
}

export interface UploadTransport {
  declare(input: CreateTransferInput, signal: AbortSignal): Promise<TransferWithChunks>;
  status(id: string, signal: AbortSignal): Promise<TransferWithChunks>;
  sendChunk(args: SendChunkArgs): Promise<void>;
  /** Sends a chunk the uploader did not read or hash; the receiver hashes it. Needed for `direct` uploads. */
  sendChunkBody?(args: SendChunkBodyArgs): Promise<void>;
  complete(id: string, signal: AbortSignal): Promise<Transfer>;
}

export type UploadPhase = 'declaring' | 'uploading' | 'verifying' | 'done';

export interface UploadProgress {
  phase: UploadPhase;
  transferId: string | null;
  bytesSent: number;
  totalBytes: number;
  chunksDone: number;
  chunkCount: number;
  /** Measured from acknowledged and in-flight bytes; null until measurable. */
  speedBps: number | null;
  etaSeconds: number | null;
  /** Chunks that were already on the server when this upload started (true resume). */
  resumedChunks: number;
  retries: number;
}

export interface UploadOptions {
  source: ChunkSource;
  meta: Omit<CreateTransferInput, 'size'>;
  transport: UploadTransport;
  sha256: Sha256Fn;
  /** Resume a transfer the client already knows about instead of declaring a new one. */
  transferId?: string | null;
  concurrency?: number;
  maxAttempts?: number;
  /**
   * Send `source.body()` slices as they are, without reading or hashing them here. The receiver still
   * hashes every chunk and the whole file. Use where hashing locally is slow (pure-JS SHA-256 on a phone).
   */
  direct?: boolean;
  /** Diagnostic events (chunk sent, acknowledged, failed, retried). */
  log?: (event: string, detail?: Record<string, string | number | boolean | null>) => void;
  /** Longest a local step (reading a chunk from the file, hashing it) may take before it is retried. */
  stepTimeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (p: UploadProgress) => void;
  /** Called once the server has assigned an id, so callers can cancel or resume by id. */
  onDeclared?: (t: TransferWithChunks) => void;
  progressIntervalMs?: number;
  now?: () => number;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new TransferHttpError(0, 'aborted', 'aborted'));
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new TransferHttpError(0, 'aborted', 'aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Rejects with a retryable error if `work` has not settled within `ms`. Mobile Safari can leave a
 * Blob read pending forever; without this the upload would sit at the same byte count with no error.
 */
function withDeadline<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new TransferHttpError(0, 'network', `${what} did not finish within ${Math.round(ms / 1000)} s.`)),
      ms,
    );
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function backoff(attempt: number): number {
  const base = Math.min(8000, 500 * 2 ** attempt);
  return base / 2 + Math.random() * (base / 2);
}

/**
 * Uploads one file with the Lele chunk protocol: declare, send missing chunks (each with its SHA-256)
 * with bounded concurrency and retries, then ask the server to verify and finalise.
 * Memory use is bounded by concurrency x chunk size.
 */
export async function uploadFile(opts: UploadOptions): Promise<Transfer> {
  const {
    source,
    transport,
    sha256,
    concurrency = CHUNKS_IN_FLIGHT,
    maxAttempts = 6,
    stepTimeoutMs = 30_000,
    progressIntervalMs = 200,
    now = () => Date.now(),
  } = opts;

  const direct = Boolean(opts.direct && source.body && transport.sendChunkBody);
  const log = opts.log ?? (() => {});
  const controller = new AbortController();
  const outer = opts.signal;
  const forwardAbort = () => controller.abort(outer?.reason);
  if (outer?.aborted) controller.abort(outer.reason);
  outer?.addEventListener('abort', forwardAbort, { once: true });
  const signal = controller.signal;

  const meter = new SpeedMeter(3000, now);
  const progress: UploadProgress = {
    phase: 'declaring',
    transferId: opts.transferId ?? null,
    bytesSent: 0,
    totalBytes: source.size,
    chunksDone: 0,
    chunkCount: 0,
    speedBps: null,
    etaSeconds: null,
    resumedChunks: 0,
    retries: 0,
  };
  let lastEmit = 0;
  const emit = (force = false) => {
    if (!opts.onProgress) return;
    const t = now();
    if (!force && t - lastEmit < progressIntervalMs) return;
    lastEmit = t;
    progress.speedBps = meter.bytesPerSecond();
    progress.etaSeconds = etaSeconds(progress.totalBytes - progress.bytesSent, progress.speedBps);
    opts.onProgress({ ...progress });
  };

  try {
    emit(true);
    let transfer = await locate();
    progress.transferId = transfer.id;
    progress.chunkCount = transfer.chunkCount;
    progress.resumedChunks = transfer.chunks.length;
    opts.onDeclared?.(transfer);

    for (let round = 0; round < 3; round++) {
      await sendMissing(transfer);
      progress.phase = 'verifying';
      emit(true);
      try {
        const done = await transport.complete(transfer.id, signal);
        progress.phase = 'done';
        progress.bytesSent = progress.totalBytes;
        emit(true);
        return done;
      } catch (err) {
        // The server reports missing chunks (e.g. one failed verification on re-read): fetch state and fill the gaps.
        if (err instanceof TransferHttpError && (err.code === 'incomplete' || err.code === 'hash_mismatch')) {
          transfer = await transport.status(transfer.id, signal);
          progress.phase = 'uploading';
          continue;
        }
        throw err;
      }
    }
    throw new TransferHttpError(409, 'incomplete', 'The PC kept reporting missing chunks.');
  } finally {
    outer?.removeEventListener('abort', forwardAbort);
  }

  async function locate(): Promise<TransferWithChunks> {
    if (opts.transferId) {
      try {
        return await transport.status(opts.transferId, signal);
      } catch (err) {
        if (!(err instanceof TransferHttpError) || (err.status !== 404 && err.status !== 410)) throw err;
        // The partial file is gone on the PC: start over (this is a full retry, not a resume).
      }
    }
    return transport.declare({ ...opts.meta, size: source.size }, signal);
  }

  async function sendMissing(transfer: TransferWithChunks): Promise<void> {
    const { size, chunkSize } = transfer;
    const queue = missingChunks(size, chunkSize, transfer.chunks);
    const have = new Set(transfer.chunks);
    let confirmed = 0;
    for (const i of have) {
      const r = chunkRange(i, size, chunkSize);
      confirmed += r.end - r.start;
    }
    const inFlight = new Map<number, number>();
    const update = () => {
      let pending = 0;
      for (const v of inFlight.values()) pending += v;
      progress.bytesSent = confirmed + pending;
      progress.chunksDone = have.size;
      meter.record(progress.bytesSent);
      emit();
    };
    progress.phase = 'uploading';
    update();
    emit(true);

    const worker = async () => {
      for (;;) {
        if (signal.aborted) throw new TransferHttpError(0, 'aborted', 'aborted');
        const index = queue.shift();
        if (index === undefined) return;
        const range = chunkRange(index, size, chunkSize);
        for (let attempt = 0; ; attempt++) {
          try {
            const t0 = now();
            log('chunk.send', { index, attempt, direct });
            if (direct) {
              const bytes = range.end - range.start;
              inFlight.set(index, 0);
              await transport.sendChunkBody!({
                id: transfer.id,
                index,
                body: source.body!(range.start, range.end),
                size: bytes,
                attempt,
                signal,
                onProgress: (loaded) => {
                  inFlight.set(index, Math.min(loaded, bytes));
                  update();
                },
              });
              inFlight.delete(index);
              have.add(index);
              confirmed += bytes;
            } else {
              const data = await withDeadline(source.read(range.start, range.end, attempt), stepTimeoutMs, `Reading chunk ${index + 1} from the file`);
              if (data.byteLength !== range.end - range.start) {
                throw new TransferHttpError(0, 'bad_request', 'The file changed while it was being sent.');
              }
              const hash = await withDeadline(sha256(data), stepTimeoutMs, `Checking chunk ${index + 1}`);
              inFlight.set(index, 0);
              await transport.sendChunk({
                id: transfer.id,
                index,
                data,
                sha256: hash,
                signal,
                onProgress: (loaded) => {
                  inFlight.set(index, Math.min(loaded, data.byteLength));
                  update();
                },
              });
              inFlight.delete(index);
              have.add(index);
              confirmed += data.byteLength;
            }
            log('chunk.ack', { index, ms: now() - t0 });
            update();
            break;
          } catch (err) {
            inFlight.delete(index);
            update();
            if (isAbortError(err) || signal.aborted) throw new TransferHttpError(0, 'aborted', 'aborted');
            const retryable = err instanceof TransferHttpError ? err.retryable : false;
            log('chunk.error', { index, attempt, retryable, message: err instanceof Error ? err.message : String(err) });
            if (!retryable || attempt + 1 >= maxAttempts) throw err;
            progress.retries++;
            emit(true);
            await sleep(backoff(attempt), signal);
          }
        }
      }
    };

    const workers = Array.from({ length: Math.max(1, Math.min(concurrency, queue.length)) }, () =>
      worker().catch((err: unknown) => {
        controller.abort(err);
        throw err;
      }),
    );
    const results = await Promise.allSettled(workers);
    const failure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failure) {
      // Prefer the original error over the "aborted" errors of sibling workers.
      const real = results.find(
        (r): r is PromiseRejectedResult => r.status === 'rejected' && !isAbortError(r.reason),
      );
      throw (real ?? failure).reason;
    }
  }
}
