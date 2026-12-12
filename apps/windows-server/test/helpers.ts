import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { InjectOptions, LightMyRequestResponse } from 'fastify';
import { CHUNK_SIZE } from '@lele/shared';
import type { ServerConfig } from '../src/config.js';
import { buildApp, type LeleApp } from '../src/server/app.js';

export const PHONE_IP = '192.168.1.50';
export const PC_IP = '192.168.1.10';

export interface TestEnv {
  lele: LeleApp;
  root: string;
  dataDir: string;
  downloadDir: string;
  clock: { now: number };
  hostToken: string;
  inject(opts: InjectOptions & { as?: 'host' | 'phone' | 'anon' | string }): Promise<LightMyRequestResponse>;
  close(): Promise<void>;
}

export function sha(data: Buffer | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export function makeConfig(root: string, overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    port: 8765,
    bindHost: '127.0.0.1',
    dataDir: path.join(root, 'data'),
    defaultDownloadDir: path.join(root, 'downloads'),
    webDir: null,
    tls: null,
    openBrowser: false,
    devOrigin: null,
    logLevel: 'silent',
    version: 'test',
    ...overrides,
  };
}

const fakeInterfaces = (): NodeJS.Dict<os.NetworkInterfaceInfo[]> => ({
  'Wi-Fi': [{ address: PC_IP, netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: `${PC_IP}/24` }],
});

export async function createEnv(opts: { root?: string; clock?: { now: number }; config?: Partial<ServerConfig> } = {}): Promise<TestEnv> {
  const root = opts.root ?? fs.mkdtempSync(path.join(os.tmpdir(), 'lele-test-'));
  const clock = opts.clock ?? { now: Date.parse('2026-06-01T12:00:00Z') };
  const config = makeConfig(root, opts.config);
  const lele = await buildApp(config, { now: () => clock.now, mdns: false, readInterfaces: fakeInterfaces });
  await lele.app.ready();
  lele.ctx.network.poll(true);
  const hostToken = lele.ctx.auth.hostToken;
  const env: TestEnv = {
    lele,
    root,
    dataDir: config.dataDir,
    downloadDir: config.defaultDownloadDir,
    clock,
    hostToken,
    inject(o) {
      const { as = 'anon', ...rest } = o;
      const headers: Record<string, string> = { ...(rest.headers as Record<string, string> | undefined) };
      let remoteAddress = '127.0.0.1';
      if (as === 'host') {
        headers.authorization = `Bearer ${hostToken}`;
        headers.host ??= 'localhost:8765';
      } else if (as === 'anon') {
        headers.host ??= 'localhost:8765';
      } else {
        // a device token (or 'phone' with no token)
        remoteAddress = PHONE_IP;
        headers.host ??= `${PC_IP}:8765`;
        if (as !== 'phone') headers.authorization = `Bearer ${as}`;
      }
      return lele.app.inject({ remoteAddress, ...rest, headers } as InjectOptions);
    },
    async close() {
      await lele.close();
    },
  };
  return env;
}

/** Runs the full pairing flow and returns the device token. */
export async function pairPhone(env: TestEnv, name = "Cipher's iPhone"): Promise<{ token: string; deviceId: string }> {
  const session = (await env.inject({ as: 'host', method: 'POST', url: '/api/pairing/create', payload: {} })).json();
  const verify = await env.inject({
    as: 'phone', method: 'POST', url: '/api/pairing/verify',
    payload: { sessionId: session.id, token: session.token, deviceName: name, platform: 'iOS' },
  });
  const { requestId, pollSecret } = verify.json();
  await env.inject({ as: 'host', method: 'POST', url: `/api/pairing/requests/${requestId}/approve` });
  const status = (await env.inject({ as: 'phone', url: `/api/pairing/status?requestId=${requestId}`, headers: { 'x-poll-secret': pollSecret } })).json();
  return { token: status.deviceToken, deviceId: status.deviceId };
}

export function bytes(size: number, seed = 1): Buffer {
  const b = Buffer.alloc(size);
  let x = seed;
  for (let i = 0; i < size; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    b[i] = x & 0xff;
  }
  return b;
}

export function chunkOf(data: Buffer, index: number): Buffer {
  return data.subarray(index * CHUNK_SIZE, Math.min(data.length, (index + 1) * CHUNK_SIZE));
}

export async function putChunk(env: TestEnv, as: string, id: string, data: Buffer, index: number, hash?: string) {
  const chunk = chunkOf(data, index);
  return env.inject({
    as, method: 'PUT', url: `/api/transfers/${id}/chunks/${index}`,
    headers: { 'content-type': 'application/octet-stream', 'x-chunk-sha256': hash ?? sha(chunk) },
    payload: chunk,
  });
}

/** Declares, uploads every chunk and completes. */
export async function upload(env: TestEnv, as: string, name: string, data: Buffer, extra: Record<string, unknown> = {}) {
  const declared = await env.inject({ as, method: 'POST', url: '/api/transfers', payload: { name, size: data.length, mimeType: 'application/octet-stream', ...extra } });
  if (declared.statusCode >= 300) return { declared, complete: declared };
  const t = declared.json();
  for (let i = 0; i < t.chunkCount; i++) {
    const r = await putChunk(env, as, t.id, data, i);
    if (r.statusCode !== 200) throw new Error(`chunk ${i}: ${r.statusCode} ${r.body}`);
  }
  const complete = await env.inject({ as, method: 'POST', url: `/api/transfers/${t.id}/complete` });
  return { declared, complete };
}
