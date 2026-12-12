import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { chunkCount, chunkRange, missingChunks } from '../src/protocol/chunks';
import { SpeedMeter } from '../src/protocol/speed';
import { TransferHttpError, sha256Js, uploadFile, type UploadTransport } from '../src/protocol/client/index';
import type { Transfer, TransferWithChunks } from '../src/types/index';

const CHUNK = 1024;

function fakeServer(size: number, opts: { failFirst?: Set<number>; corrupt?: Set<number>; preReceived?: number[] } = {}) {
  const received = new Map<number, Uint8Array>();
  for (const i of opts.preReceived ?? []) received.set(i, new Uint8Array(0));
  const sent: number[] = [];
  const base: Transfer = {
    id: 'transfer-1', direction: 'phone_to_pc', name: 'a.bin', mimeType: 'application/octet-stream', size,
    chunkSize: CHUNK, chunkCount: chunkCount(size, CHUNK), receivedChunks: 0, bytesTransferred: 0, status: 'pending',
    deviceId: 'dev', deviceName: 'phone', sha256: null, error: null, createdAt: 0, startedAt: null, completedAt: null,
    updatedAt: 0, speedBps: null,
  };
  const view = (): TransferWithChunks => ({ ...base, chunks: [...received.keys()].sort((a, b) => a - b) });
  const failFirst = new Set(opts.failFirst);
  const transport: UploadTransport = {
    declare: async () => view(),
    status: async () => view(),
    sendChunk: async ({ index, data, sha256, onProgress }) => {
      sent.push(index);
      if (failFirst.delete(index)) throw new TransferHttpError(0, 'network', 'connection reset');
      const actual = createHash('sha256').update(data).digest('hex');
      if (actual !== sha256) throw new TransferHttpError(422, 'hash_mismatch', 'bad');
      onProgress(data.byteLength);
      received.set(index, data);
    },
    complete: async () => {
      if (received.size !== base.chunkCount) throw new TransferHttpError(409, 'incomplete', 'missing');
      return { ...base, status: 'completed' };
    },
  };
  return { transport, received, sent };
}

function source(bytes: Uint8Array) {
  return { size: bytes.byteLength, read: async (s: number, e: number) => bytes.slice(s, e) };
}

describe('chunk math', () => {
  it('splits sizes into chunks, with one chunk for empty files', () => {
    expect(chunkCount(0, CHUNK)).toBe(1);
    expect(chunkCount(CHUNK, CHUNK)).toBe(1);
    expect(chunkCount(CHUNK + 1, CHUNK)).toBe(2);
    expect(chunkRange(1, CHUNK + 1, CHUNK)).toEqual({ index: 1, start: CHUNK, end: CHUNK + 1 });
    expect(() => chunkRange(2, CHUNK + 1, CHUNK)).toThrow(RangeError);
    expect(missingChunks(CHUNK * 4, CHUNK, [0, 2])).toEqual([1, 3]);
  });
});

describe('uploadFile', () => {
  it('uploads every chunk and assembles identical bytes', async () => {
    const bytes = new Uint8Array(CHUNK * 5 + 17).map((_, i) => i % 251);
    const srv = fakeServer(bytes.byteLength);
    const result = await uploadFile({ source: source(bytes), meta: { name: 'a.bin', mimeType: 'x' }, transport: srv.transport, sha256: sha256Js });
    expect(result.status).toBe('completed');
    const joined = Buffer.concat([...srv.received.entries()].sort((a, b) => a[0] - b[0]).map(([, d]) => d));
    expect(joined.equals(Buffer.from(bytes))).toBe(true);
  });

  it('retries a chunk after a network error', async () => {
    const bytes = new Uint8Array(CHUNK * 3);
    const srv = fakeServer(bytes.byteLength, { failFirst: new Set([1]) });
    let retries = 0;
    await uploadFile({
      source: source(bytes), meta: { name: 'a', mimeType: 'x' }, transport: srv.transport, sha256: sha256Js,
      onProgress: (p) => { retries = p.retries; },
    });
    expect(srv.sent.filter((i) => i === 1)).toHaveLength(2);
    expect(retries).toBe(1);
  });

  it('resumes: only sends chunks the server does not have', async () => {
    const bytes = new Uint8Array(CHUNK * 4);
    const srv = fakeServer(bytes.byteLength, { preReceived: [0, 1] });
    let resumed = 0;
    await uploadFile({
      source: source(bytes), meta: { name: 'a', mimeType: 'x' }, transport: srv.transport, sha256: sha256Js,
      transferId: 'transfer-1', onProgress: (p) => { resumed = p.resumedChunks; },
    });
    expect(srv.sent.sort()).toEqual([2, 3]);
    expect(resumed).toBe(2);
  });

  it('stops on abort without completing', async () => {
    const bytes = new Uint8Array(CHUNK * 50);
    const srv = fakeServer(bytes.byteLength);
    const ac = new AbortController();
    const slow = { ...srv.transport, sendChunk: async (a: Parameters<UploadTransport['sendChunk']>[0]) => {
      await new Promise((r) => setTimeout(r, 5));
      if (a.index === 3) ac.abort();
      return srv.transport.sendChunk(a);
    } };
    await expect(uploadFile({ source: source(bytes), meta: { name: 'a', mimeType: 'x' }, transport: slow, sha256: sha256Js, signal: ac.signal, concurrency: 1 }))
      .rejects.toMatchObject({ code: 'aborted' });
    expect(srv.received.size).toBeLessThan(50);
  });

  it('does not retry non-retryable errors', async () => {
    const bytes = new Uint8Array(CHUNK);
    const srv = fakeServer(bytes.byteLength);
    const t = { ...srv.transport, sendChunk: async () => { throw new TransferHttpError(401, 'unauthorized', 'no'); } };
    await expect(uploadFile({ source: source(bytes), meta: { name: 'a', mimeType: 'x' }, transport: t, sha256: sha256Js }))
      .rejects.toMatchObject({ code: 'unauthorized' });
  });
});

describe('SpeedMeter', () => {
  it('reports measured throughput over the window', () => {
    let t = 0;
    const m = new SpeedMeter(3000, () => t);
    m.record(0);
    expect(m.bytesPerSecond()).toBeNull();
    t = 1000; m.record(1_000_000);
    expect(m.bytesPerSecond()).toBe(1_000_000);
  });
});

describe('sha256Js', () => {
  it('matches node:crypto', async () => {
    const data = new TextEncoder().encode('lele');
    expect(await sha256Js(data)).toBe(createHash('sha256').update(data).digest('hex'));
  });
});
