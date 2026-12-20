import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Transform, type Readable, type TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  CHUNK_SIZE,
  LIMITS,
  SpeedMeter,
  chunkCount,
  chunkRange,
  type CreateTransferInput,
  type Settings,
  type Transfer,
  type TransferDirection,
  type TransferWithChunks,
} from '@lele/shared';
import type { TransferRepository, TransferRow } from '../storage/repositories.js';
import { AppError, badRequest, conflict, gone, notFound } from '../utils/errors.js';
import { isInside, nameCandidates, sanitizeFileName } from '../utils/filename.js';
import { randomId } from '../security/tokens.js';
import type { Clock } from '../utils/clock.js';

export const PARTIAL_DIR_NAME = '.lele-partial';

export interface TransferEvents {
  updated(t: Transfer): void;
  progress(t: { id: string; deviceId: string; bytesTransferred: number; receivedChunks: number; speedBps: number | null }): void;
  removed(t: { id: string; deviceId: string }): void;
}

interface Live {
  deviceId: string;
  size: number;
  confirmed: number;
  received: number;
  meter: SpeedMeter;
  inFlight: Map<number, number>;
  writers: Set<AbortController>;
  lastProgressEmit: number;
}

/** Counts and hashes bytes as they pass, and refuses to pass more than `limit`. */
class HashingCounter extends Transform {
  readonly hash = createHash('sha256');
  bytes = 0;

  constructor(
    private readonly limit: number,
    private readonly onBytes: (total: number) => void,
  ) {
    super();
  }

  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    this.bytes += chunk.byteLength;
    if (this.bytes > this.limit) {
      cb(new AppError(400, 'length_mismatch', `Chunk is larger than the expected ${this.limit} bytes.`));
      return;
    }
    this.hash.update(chunk);
    this.onBytes(this.bytes);
    cb(null, chunk);
  }
}

async function statfsFree(dir: string): Promise<number | null> {
  try {
    const s = await fsp.statfs(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Publishes `src` as `dir/<name>` without ever overwriting: a hard link fails with EEXIST if the name is taken,
 * so concurrent finalisations cannot clobber each other. Falls back to an exclusive copy on filesystems
 * without hard links (FAT32/exFAT drives).
 */
export async function publishNoClobber(src: string, dir: string, name: string): Promise<string> {
  for (const candidate of nameCandidates(name)) {
    const target = path.join(dir, candidate);
    if (!isInside(dir, target)) throw badRequest('Unsafe file name.');
    try {
      await fsp.link(src, target);
      await fsp.rm(src, { force: true });
      return target;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EEXIST') continue;
      if (code === 'EPERM' || code === 'ENOTSUP' || code === 'EXDEV' || code === 'EINVAL' || code === 'ENOSYS') {
        try {
          await fsp.copyFile(src, target, fs.constants.COPYFILE_EXCL);
          await fsp.rm(src, { force: true });
          return target;
        } catch (copyErr) {
          if ((copyErr as NodeJS.ErrnoException).code === 'EEXIST') continue;
          throw copyErr;
        }
      }
      throw err;
    }
  }
  throw conflict('Could not find a free file name.');
}

export class TransferEngine {
  private readonly live = new Map<string, Live>();

  constructor(
    private readonly repo: TransferRepository,
    private readonly settings: () => Settings,
    private readonly outboxDir: string,
    private readonly events: TransferEvents,
    private readonly now: Clock,
  ) {}

  partialDir(): string {
    return path.join(this.settings().downloadDir, PARTIAL_DIR_NAME);
  }

  // ---------------------------------------------------------------- declare

  async declare(
    input: CreateTransferInput,
    sender: { deviceId: string; deviceName: string; direction: TransferDirection },
  ): Promise<TransferWithChunks> {
    const settings = this.settings();
    if (sender.direction === 'phone_to_pc' && !settings.acceptIncoming) {
      throw new AppError(403, 'not_accepting', 'This PC is not accepting files right now. Turn on receiving on the PC.');
    }
    if (input.size > settings.maxFileSizeBytes) {
      throw new AppError(413, 'payload_too_large', `Files over ${settings.maxFileSizeBytes} bytes are not accepted (setting: maximum file size).`);
    }
    const name = sanitizeFileName(input.name);
    const fingerprint = [sender.direction, sender.deviceId, name, input.size, input.lastModified ?? ''].join('|');

    // Same file from the same device, not finished: resume it instead of starting again.
    const existing = this.repo.findResumable(fingerprint);
    if (existing?.partial_path && (await exists(existing.partial_path))) {
      this.repo.update(existing.id, { status: 'uploading', error: null, updated_at: this.now() });
      const row = this.repo.get(existing.id)!;
      this.events.updated(this.view(row));
      return this.withChunks(row);
    }

    const dir = sender.direction === 'phone_to_pc' ? this.partialDir() : this.outboxDir;
    await fsp.mkdir(dir, { recursive: true });
    const free = await statfsFree(dir);
    if (free !== null && input.size + LIMITS.minFreeSpaceMarginBytes > free) {
      throw new AppError(507, 'insufficient_storage', `Not enough free space on the PC: ${name} needs ${input.size} bytes.`);
    }

    const id = randomId();
    const partial = path.join(dir, `${id}.part`);
    await fsp.writeFile(partial, '', { flag: 'wx' });
    const t = this.now();
    const row: TransferRow = {
      id,
      direction: sender.direction,
      name,
      mime_type: input.mimeType || 'application/octet-stream',
      size: input.size,
      chunk_size: CHUNK_SIZE,
      chunk_count: chunkCount(input.size, CHUNK_SIZE),
      status: 'pending',
      device_id: sender.deviceId,
      device_name: sender.deviceName,
      fingerprint,
      partial_path: partial,
      saved_path: null,
      sha256: null,
      error: null,
      bytes_transferred: 0,
      created_at: t,
      started_at: null,
      completed_at: null,
      updated_at: t,
    };
    this.repo.insert(row);
    this.events.updated(this.view(row));
    return this.withChunks(row);
  }

  // ---------------------------------------------------------------- chunks

  /**
   * Streams one chunk straight to its offset in the partial file while hashing it.
   * Nothing is buffered beyond the stream's high-water mark, and backpressure flows to the socket.
   */
  async writeChunk(
    id: string,
    index: number,
    body: Readable,
    opts: { expectedSha256: string | null; contentLength: number | null; signal?: AbortSignal },
  ): Promise<TransferWithChunks> {
    const row = this.mustGet(id);
    this.assertWritable(row);
    let range;
    try {
      range = chunkRange(index, row.size, row.chunk_size);
    } catch {
      throw badRequest(`Chunk ${index} is out of range for this file.`);
    }
    const expected = range.end - range.start;
    if (opts.contentLength !== null && opts.contentLength !== expected) {
      throw new AppError(400, 'length_mismatch', `Chunk ${index} must be ${expected} bytes, got ${opts.contentLength}.`);
    }

    const live = this.liveState(row);
    const ac = new AbortController();
    const onOuterAbort = () => ac.abort();
    opts.signal?.addEventListener('abort', onOuterAbort, { once: true });
    live.writers.add(ac);
    if (row.status === 'pending') {
      this.repo.update(id, { status: 'uploading', started_at: this.now(), updated_at: this.now() });
      this.events.updated(this.view(this.mustGet(id)));
    }

    const counter = new HashingCounter(expected, (n) => {
      live.inFlight.set(index, n);
      this.emitProgress(id);
    });
    try {
      // 'r+' writes in place at `start` without truncating; positions beyond EOF extend the file.
      const out = fs.createWriteStream(row.partial_path!, { flags: 'r+', start: range.start, highWaterMark: 1024 * 1024 });
      await pipeline(body, counter, out, { signal: ac.signal });
    } catch (err) {
      live.inFlight.delete(index);
      if (err instanceof AppError) throw err;
      if (this.mustGet(id).status === 'cancelled') throw gone('This transfer was cancelled.');
      throw new AppError(400, 'bad_request', `Chunk ${index} was interrupted: ${(err as Error).message}`);
    } finally {
      live.writers.delete(ac);
      opts.signal?.removeEventListener('abort', onOuterAbort);
    }
    live.inFlight.delete(index);

    if (counter.bytes !== expected) {
      throw new AppError(400, 'length_mismatch', `Chunk ${index} was ${counter.bytes} bytes, expected ${expected}.`);
    }
    const actual = counter.hash.digest('hex');
    if (opts.expectedSha256 !== null && actual !== opts.expectedSha256) {
      throw new AppError(422, 'hash_mismatch', `Chunk ${index} failed its SHA-256 check and was discarded. It will be re-sent.`);
    }
    const current = this.mustGet(id);
    if (current.status === 'cancelled') throw gone('This transfer was cancelled.');

    this.repo.putChunk(id, index, actual);
    live.confirmed = this.confirmedBytes(current);
    live.received = this.repo.chunkCount(id);
    this.repo.update(id, { bytes_transferred: live.confirmed, updated_at: this.now() });
    this.emitProgress(id, true);
    return this.withChunks(this.mustGet(id));
  }

  // ---------------------------------------------------------------- complete

  /**
   * Re-reads the assembled file once: re-verifies every chunk hash (catching disk/write errors), computes the
   * whole-file SHA-256, flushes to disk, and publishes it without overwriting anything.
   */
  async complete(id: string): Promise<Transfer> {
    const row = this.mustGet(id);
    if (row.status === 'completed' || row.status === 'ready') return this.view(row);
    this.assertWritable(row);
    const chunks = this.repo.chunks(id);
    if (chunks.length !== row.chunk_count) {
      const have = new Set(chunks.map((c) => c.idx));
      const missing = Array.from({ length: row.chunk_count }, (_, i) => i).filter((i) => !have.has(i));
      throw new AppError(409, 'incomplete', `${missing.length} chunk(s) still missing.`, { missing: missing.slice(0, 100) });
    }

    this.repo.update(id, { status: 'verifying', updated_at: this.now() });
    this.events.updated(this.view(this.mustGet(id)));

    let fileHash: string;
    try {
      const { sha256, badChunks } = await this.rehash(row, chunks);
      if (badChunks.length > 0) {
        this.repo.deleteChunks(id, badChunks);
        this.repo.update(id, { status: 'uploading', updated_at: this.now() });
        this.events.updated(this.view(this.mustGet(id)));
        throw new AppError(409, 'incomplete', `${badChunks.length} chunk(s) did not match on disk and must be re-sent.`, { missing: badChunks });
      }
      fileHash = sha256;
      const fh = await fsp.open(row.partial_path!, 'r+');
      try {
        await fh.truncate(row.size); // drop anything past the end, e.g. from an earlier larger write
        await fh.sync();
      } finally {
        await fh.close();
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      return this.fail(id, `Verification failed: ${(err as Error).message}`);
    }

    const t = this.now();
    if (row.direction === 'phone_to_pc') {
      let saved: string;
      try {
        const dir = this.settings().downloadDir;
        await fsp.mkdir(dir, { recursive: true });
        saved = await publishNoClobber(row.partial_path!, dir, row.name);
      } catch (err) {
        if (err instanceof AppError) throw err;
        return this.fail(id, `Could not save the file: ${(err as Error).message}`);
      }
      this.repo.update(id, {
        status: 'completed',
        name: path.basename(saved),
        saved_path: saved,
        partial_path: null,
        sha256: fileHash,
        bytes_transferred: row.size,
        completed_at: t,
        updated_at: t,
      });
      this.repo.deleteChunks(id);
    } else {
      const ready = path.join(this.outboxDir, `${id}.bin`);
      await fsp.rename(row.partial_path!, ready);
      this.repo.update(id, {
        status: 'ready',
        partial_path: null,
        saved_path: ready,
        sha256: fileHash,
        bytes_transferred: 0,
        updated_at: t,
      });
      this.repo.deleteChunks(id);
    }
    this.live.delete(id);
    const done = this.view(this.mustGet(id));
    this.events.updated(done);
    return done;
  }

  private async rehash(row: TransferRow, chunks: { idx: number; sha256: string }[]): Promise<{ sha256: string; badChunks: number[] }> {
    const whole = createHash('sha256');
    const bad: number[] = [];
    let index = 0;
    let chunkHash = createHash('sha256');
    let inChunk = 0;
    const stream = fs.createReadStream(row.partial_path!, { start: 0, end: Math.max(0, row.size - 1), highWaterMark: 1024 * 1024 });
    const finishChunk = () => {
      if (chunkHash.digest('hex') !== chunks[index]?.sha256) bad.push(index);
      index++;
      chunkHash = createHash('sha256');
      inChunk = 0;
    };
    if (row.size > 0) {
      for await (const buf of stream as AsyncIterable<Buffer>) {
        whole.update(buf);
        let offset = 0;
        while (offset < buf.byteLength) {
          const take = Math.min(row.chunk_size - inChunk, buf.byteLength - offset);
          chunkHash.update(buf.subarray(offset, offset + take));
          inChunk += take;
          offset += take;
          if (inChunk === row.chunk_size) finishChunk();
        }
      }
    } else {
      stream.destroy();
    }
    if (inChunk > 0 || row.size === 0) finishChunk();
    if (index !== row.chunk_count) {
      // File is shorter than declared: everything from `index` on is missing.
      for (let i = index; i < row.chunk_count; i++) bad.push(i);
    }
    return { sha256: whole.digest('hex'), badChunks: bad };
  }

  // ---------------------------------------------------------------- cancel / remove

  async cancel(id: string): Promise<Transfer> {
    const row = this.mustGet(id);
    if (row.status === 'completed' && row.direction === 'phone_to_pc') {
      throw conflict('This file has already been saved. Delete it from the download folder if you do not want it.');
    }
    if (row.status === 'cancelled' || row.status === 'expired') return this.view(row);
    // Mark first so in-flight chunk writes see the cancellation when they unwind.
    this.repo.update(id, {
      status: 'cancelled',
      partial_path: null,
      saved_path: row.direction === 'pc_to_phone' ? null : row.saved_path,
      updated_at: this.now(),
    });
    this.repo.deleteChunks(id);
    const live = this.live.get(id);
    for (const w of live?.writers ?? []) w.abort();
    this.live.delete(id);
    const file = row.partial_path ?? (row.direction === 'pc_to_phone' ? row.saved_path : null);
    if (file) await fsp.rm(file, { force: true }).catch(() => {});
    const view = this.view(this.mustGet(id));
    this.events.updated(view);
    return view;
  }

  // ---------------------------------------------------------------- downloads (pc_to_phone)

  markDownloading(id: string): void {
    const row = this.mustGet(id);
    if (row.status === 'ready' || row.status === 'completed') {
      this.repo.update(id, { status: 'downloading', started_at: row.started_at ?? this.now(), updated_at: this.now() });
      this.events.updated(this.view(this.mustGet(id)));
    }
  }

  downloadProgress(id: string, bytesSent: number): void {
    const row = this.repo.get(id);
    if (!row) return;
    const live = this.liveState(row);
    live.meter.record(bytesSent);
    const t = this.now();
    if (t - live.lastProgressEmit < 250) return;
    live.lastProgressEmit = t;
    this.repo.update(id, { bytes_transferred: bytesSent, updated_at: t });
    this.events.progress({ id, deviceId: row.device_id, bytesTransferred: bytesSent, receivedChunks: 0, speedBps: live.meter.bytesPerSecond() });
  }

  downloadFinished(id: string, complete: boolean): void {
    const row = this.repo.get(id);
    if (!row || row.status === 'cancelled' || row.status === 'expired') return;
    const t = this.now();
    if (complete) {
      this.repo.update(id, { status: 'completed', bytes_transferred: row.size, completed_at: t, updated_at: t });
    } else if (row.status === 'downloading') {
      // Interrupted: the file stays in the outbox, so the phone can try again.
      this.repo.update(id, { status: row.completed_at ? 'completed' : 'ready', updated_at: t });
    }
    this.live.delete(id);
    this.events.updated(this.view(this.mustGet(id)));
  }

  // ---------------------------------------------------------------- queries

  get(id: string): TransferWithChunks {
    return this.withChunks(this.mustGet(id));
  }

  row(id: string): TransferRow {
    return this.mustGet(id);
  }

  list(opts: { limit: number; deviceId?: string; direction?: TransferDirection }): Transfer[] {
    return this.repo.list(opts).map((r) => this.view(r));
  }

  // ---------------------------------------------------------------- maintenance

  /** Run on startup: fix states a crash could leave behind, and delete orphaned partial files. */
  async recover(): Promise<void> {
    const t = this.now();
    for (const r of this.repo.byStatus(['verifying'])) this.repo.update(r.id, { status: 'uploading', updated_at: t });
    for (const r of this.repo.byStatus(['downloading'])) {
      this.repo.update(r.id, { status: r.completed_at ? 'completed' : 'ready', updated_at: t });
    }
    const known = this.repo.allPartialPaths();
    for (const dir of [this.partialDir(), this.outboxDir]) {
      let entries: string[] = [];
      try {
        entries = await fsp.readdir(dir);
      } catch {
        continue;
      }
      for (const e of entries) {
        if (!e.endsWith('.part')) continue;
        const full = path.join(dir, e);
        if (!known.has(full)) await fsp.rm(full, { force: true }).catch(() => {});
      }
    }
  }

  /** Expires abandoned uploads and outbox files past retention. Returns how many were removed. */
  async sweep(): Promise<number> {
    const t = this.now();
    let removed = 0;
    const abandonedBefore = t - LIMITS.abandonedPartialHours * 3_600_000;
    for (const r of this.repo.byStatus(['pending', 'uploading', 'failed'])) {
      if (r.updated_at > abandonedBefore || this.live.get(r.id)?.writers.size) continue;
      if (r.partial_path) await fsp.rm(r.partial_path, { force: true }).catch(() => {});
      this.repo.deleteChunks(r.id);
      this.repo.update(r.id, { status: 'expired', partial_path: null, error: 'Abandoned: no data for 24 hours.', updated_at: t });
      this.events.updated(this.view(this.mustGet(r.id)));
      removed++;
    }
    const retentionBefore = t - this.settings().outboxRetentionHours * 3_600_000;
    for (const r of this.repo.byStatus(['ready', 'completed'])) {
      if (r.direction !== 'pc_to_phone' || r.updated_at > retentionBefore) continue;
      if (r.saved_path) await fsp.rm(r.saved_path, { force: true }).catch(() => {});
      this.repo.update(r.id, { status: r.status === 'completed' ? 'completed' : 'expired', saved_path: null, updated_at: t });
      this.events.updated(this.view(this.mustGet(r.id)));
      removed++;
    }
    return removed;
  }

  // ---------------------------------------------------------------- helpers

  view(row: TransferRow): Transfer {
    const live = this.live.get(row.id);
    const received = row.status === 'pending' || row.status === 'uploading' || row.status === 'verifying' || row.status === 'failed'
      ? this.repo.chunkCount(row.id)
      : row.status === 'completed' || row.status === 'ready' || row.status === 'downloading'
        ? row.chunk_count
        : 0;
    return {
      id: row.id,
      direction: row.direction,
      name: row.name,
      mimeType: row.mime_type,
      size: row.size,
      chunkSize: row.chunk_size,
      chunkCount: row.chunk_count,
      receivedChunks: received,
      bytesTransferred: row.bytes_transferred,
      status: row.status,
      deviceId: row.device_id,
      deviceName: row.device_name,
      sha256: row.sha256,
      savedPath: row.direction === 'phone_to_pc' ? row.saved_path : null,
      error: row.error,
      createdAt: row.created_at,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      updatedAt: row.updated_at,
      speedBps: live ? live.meter.bytesPerSecond() : null,
    };
  }

  private withChunks(row: TransferRow): TransferWithChunks {
    return { ...this.view(row), chunks: this.repo.chunks(row.id).map((c) => c.idx) };
  }

  private mustGet(id: string): TransferRow {
    const row = this.repo.get(id);
    if (!row) throw notFound('Unknown transfer.');
    return row;
  }

  private assertWritable(row: TransferRow): void {
    if (row.status === 'cancelled') throw gone('This transfer was cancelled.');
    if (row.status === 'expired') throw gone('This transfer expired. Send the file again.');
    if (row.status === 'verifying') throw conflict('This transfer is being verified.');
    if (!['pending', 'uploading', 'failed'].includes(row.status)) throw conflict(`This transfer is already ${row.status}.`);
    if (!row.partial_path) throw gone('The partial file is gone. Send the file again.');
  }

  private fail(id: string, message: string): Transfer {
    this.repo.update(id, { status: 'failed', error: message, updated_at: this.now() });
    const view = this.view(this.mustGet(id));
    this.events.updated(view);
    return view;
  }

  private confirmedBytes(row: TransferRow): number {
    const chunks = this.repo.chunks(row.id);
    let total = 0;
    for (const c of chunks) {
      const r = chunkRange(c.idx, row.size, row.chunk_size);
      total += r.end - r.start;
    }
    return total;
  }

  private liveState(row: TransferRow): Live {
    let live = this.live.get(row.id);
    if (!live) {
      live = {
        deviceId: row.device_id,
        size: row.size,
        confirmed: row.bytes_transferred,
        received: this.repo.chunkCount(row.id),
        meter: new SpeedMeter(3000, this.now),
        inFlight: new Map(),
        writers: new Set(),
        lastProgressEmit: 0,
      };
      this.live.set(row.id, live);
    }
    return live;
  }

  private emitProgress(id: string, force = false): void {
    const live = this.live.get(id);
    if (!live) return;
    let inFlight = 0;
    for (const v of live.inFlight.values()) inFlight += v;
    const total = live.confirmed + inFlight;
    live.meter.record(total);
    const t = this.now();
    if (!force && t - live.lastProgressEmit < 250) return;
    live.lastProgressEmit = t;
    this.events.progress({
      id,
      deviceId: live.deviceId,
      bytesTransferred: Math.min(total, live.size),
      receivedChunks: live.received,
      speedBps: live.meter.bytesPerSecond(),
    });
  }
}
