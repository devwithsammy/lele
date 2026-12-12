/**
 * End-to-end check over real HTTP on this machine, using the same client core the browser uses.
 *
 *   npm run e2e                 # 2 GiB file
 *   LELE_E2E_MB=500 npm run e2e
 *
 * It creates a test file, starts a server on a random port, pairs a simulated phone, uploads the file
 * (interrupting it halfway and resuming), checks the received file's SHA-256 and the server's peak memory,
 * then sends a file back PC -> phone and checks that download too.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  CHUNK_HASH_HEADER,
  POLL_SECRET_HEADER,
  type Transfer,
  type TransferWithChunks,
} from '@lele/shared';
import { TransferHttpError, sha256Js, uploadFile, type ChunkSource, type UploadTransport } from '@lele/shared/client';
import { buildApp } from '../src/server/app.js';
import { makeConfig } from '../test/helpers.js';

const MB = 1024 * 1024;
const sizeMb = Number(process.env.LELE_E2E_MB ?? 2048);
const useJsHash = process.env.LELE_E2E_JS_HASH === '1';

function fmt(bytes: number): string {
  return bytes >= 1024 * MB ? `${(bytes / 1024 / MB).toFixed(2)} GiB` : `${(bytes / MB).toFixed(1)} MiB`;
}

async function sha256File(file: string): Promise<string> {
  const h = createHash('sha256');
  for await (const b of fs.createReadStream(file, { highWaterMark: 4 * MB })) h.update(b as Buffer);
  return h.digest('hex');
}

async function makeFile(file: string, size: number): Promise<void> {
  const fh = await fsp.open(file, 'w');
  const block = Buffer.alloc(4 * MB);
  let x = 12345;
  for (let written = 0; written < size; ) {
    for (let i = 0; i < block.length; i += 4) {
      x = (x * 1103515245 + 12345) >>> 0;
      block.writeUInt32LE(x, i);
    }
    const n = Math.min(block.length, size - written);
    await fh.write(block, 0, n);
    written += n;
  }
  await fh.close();
}

function fileSource(fh: fsp.FileHandle, size: number): ChunkSource {
  return {
    size,
    async read(start, end) {
      const buf = Buffer.allocUnsafe(end - start);
      const { bytesRead } = await fh.read(buf, 0, buf.length, start);
      return buf.subarray(0, bytesRead);
    },
  };
}

function fetchTransport(origin: string, token: string): UploadTransport {
  const call = async <T>(method: string, url: string, body: unknown, signal: AbortSignal): Promise<T> => {
    let res: Response;
    try {
      res = await fetch(origin + url, {
        method,
        signal,
        headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      if (signal.aborted) throw new TransferHttpError(0, 'aborted', 'aborted');
      throw new TransferHttpError(0, 'network', (err as Error).message);
    }
    const json = (await res.json()) as T & { error?: { code: never; message: string } };
    if (!res.ok) throw new TransferHttpError(res.status, json.error?.code ?? 'internal', json.error?.message ?? res.statusText);
    return json;
  };
  return {
    declare: (input, signal) => call<TransferWithChunks>('POST', '/api/transfers', input, signal),
    status: (id, signal) => call<TransferWithChunks>('GET', `/api/transfers/${id}`, undefined, signal),
    complete: (id, signal) => call<Transfer>('POST', `/api/transfers/${id}/complete`, {}, signal),
    async sendChunk({ id, index, data, sha256, onProgress, signal }) {
      let res: Response;
      try {
        res = await fetch(`${origin}/api/transfers/${id}/chunks/${index}`, {
          method: 'PUT',
          signal,
          body: data as Uint8Array<ArrayBuffer>,
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', [CHUNK_HASH_HEADER]: sha256 },
        });
      } catch (err) {
        if (signal.aborted) throw new TransferHttpError(0, 'aborted', 'aborted');
        throw new TransferHttpError(0, 'network', (err as Error).message);
      }
      const json = (await res.json()) as { error?: { code: never; message: string } };
      if (!res.ok) throw new TransferHttpError(res.status, json.error?.code ?? 'internal', json.error?.message ?? '');
      onProgress(data.byteLength);
    },
  };
}

async function main(): Promise<void> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'lele-e2e-'));
  const size = Math.round(sizeMb * MB);
  const srcFile = path.join(root, 'source-video.mov');
  console.log(`Creating a ${fmt(size)} test file...`);
  await makeFile(srcFile, size);
  const expected = await sha256File(srcFile);

  const { app, ctx, close } = await buildApp(makeConfig(root, { logLevel: 'warn' }), { mdns: false });
  await app.listen({ port: 0, host: '127.0.0.1' });
  ctx.startBackground();
  const origin = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

  let peakRss = process.memoryUsage().rss;
  const rssTimer = setInterval(() => (peakRss = Math.max(peakRss, process.memoryUsage().rss)), 100);

  try {
    // ---- pair
    const host = (await (await fetch(`${origin}/api/host/session`)).json()) as { token: string };
    const hostHeaders = { authorization: `Bearer ${host.token}`, 'content-type': 'application/json' };
    const session = (await (await fetch(`${origin}/api/pairing/create`, { method: 'POST', headers: hostHeaders, body: '{}' })).json()) as { id: string; token: string };
    const verify = (await (await fetch(`${origin}/api/pairing/verify`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: session.id, token: session.token, deviceName: 'E2E iPhone', platform: 'iOS' }),
    })).json()) as { requestId: string; pollSecret: string };
    await fetch(`${origin}/api/pairing/requests/${verify.requestId}/approve`, { method: 'POST', headers: hostHeaders, body: '{}' });
    const paired = (await (await fetch(`${origin}/api/pairing/status?requestId=${verify.requestId}`, { headers: { [POLL_SECRET_HEADER]: verify.pollSecret } })).json()) as { deviceToken: string; deviceId: string };
    console.log('Paired.');

    // ---- upload, interrupted halfway
    const fh = await fsp.open(srcFile, 'r');
    const source = fileSource(fh, size);
    const transport = fetchTransport(origin, paired.deviceToken);
    const sha256 = useJsHash ? sha256Js : async (d: Uint8Array) => createHash('sha256').update(d).digest('hex');
    const meta = { name: 'IMG_4242.MOV', mimeType: 'video/quicktime', lastModified: 1_700_000_000_000 };
    const interrupt = new AbortController();
    let transferId: string | null = null;
    const t0 = performance.now();
    try {
      await uploadFile({
        source, meta, transport, sha256, signal: interrupt.signal,
        onDeclared: (t) => (transferId = t.id),
        onProgress: (p) => {
          if (p.bytesSent > size / 2) interrupt.abort();
        },
      });
      throw new Error('expected the first upload to be interrupted');
    } catch (err) {
      if (!(err instanceof TransferHttpError && err.code === 'aborted')) throw err;
    }
    // Let chunks that were already on the wire land before asking the PC what it has.
    await new Promise((r) => setTimeout(r, 300));
    const afterInterrupt = (await transport.status(transferId!, new AbortController().signal)).chunks.length;
    console.log(`Interrupted after ${afterInterrupt} chunk(s). Resuming...`);

    let resumed = 0;
    let lastSpeed: number | null = null;
    const done = await uploadFile({
      source, meta, transport, sha256, transferId,
      onProgress: (p) => {
        resumed = p.resumedChunks;
        if (p.speedBps) lastSpeed = p.speedBps;
      },
    });
    const seconds = (performance.now() - t0) / 1000;
    await fh.close();

    const savedPath = (await (await fetch(`${origin}/api/transfers/${done.id}`, { headers: hostHeaders })).json() as Transfer).savedPath!;
    const received = await sha256File(savedPath);
    const ok = received === expected && done.sha256 === expected && resumed === afterInterrupt && resumed > 0;
    console.log([
      '',
      `Upload phone -> PC: ${fmt(size)} in ${seconds.toFixed(1)} s (${fmt(size / seconds)}/s over loopback, ${useJsHash ? 'JS' : 'native'} hashing)`,
      `  last measured speed:      ${lastSpeed ? fmt(lastSpeed) + '/s' : 'n/a'}`,
      `  resumed with:             ${resumed} chunk(s) already on the PC (not re-sent)`,
      `  source SHA-256:           ${expected}`,
      `  saved file SHA-256:       ${received}`,
      `  server-reported SHA-256:  ${done.sha256}`,
      `  saved as:                 ${savedPath}`,
    ].join('\n'));
    if (!ok) throw new Error('UPLOAD CHECK FAILED');

    // ---- PC -> phone
    const back = path.join(root, 'from-pc.bin');
    const backSize = Math.min(size, 256 * MB);
    await makeFile(back, backSize);
    const backHash = await sha256File(back);
    const bfh = await fsp.open(back, 'r');
    const hostTransport = fetchTransport(origin, host.token);
    const outgoing = await uploadFile({
      source: fileSource(bfh, backSize), transport: hostTransport, sha256,
      meta: { name: 'from-pc.bin', mimeType: 'application/octet-stream', targetDeviceId: paired.deviceId },
    });
    await bfh.close();
    const ticket = (await (await fetch(`${origin}/api/files/${outgoing.id}/ticket`, { method: 'POST', headers: { authorization: `Bearer ${paired.deviceToken}` } })).json()) as { url: string };
    const t1 = performance.now();
    const res = await fetch(origin + ticket.url);
    const h = createHash('sha256');
    let got = 0;
    for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
      h.update(part);
      got += part.byteLength;
    }
    const dlSeconds = (performance.now() - t1) / 1000;
    const dlHash = h.digest('hex');
    console.log(`\nDownload PC -> phone: ${fmt(got)} in ${dlSeconds.toFixed(1)} s, SHA-256 ${dlHash === backHash ? 'matches' : 'MISMATCH'} (header ${res.headers.get('x-content-sha256') === backHash ? 'matches' : 'MISMATCH'})`);
    if (dlHash !== backHash) throw new Error('DOWNLOAD CHECK FAILED');

    clearInterval(rssTimer);
    console.log(`\nPeak RSS of this process (server + test client): ${fmt(peakRss)} for a ${fmt(size)} file.`);
    console.log('\nE2E PASSED');
  } finally {
    clearInterval(rssTimer);
    await close();
    await fsp.rm(root, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
