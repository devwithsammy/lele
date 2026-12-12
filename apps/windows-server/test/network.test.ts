import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CHUNK_SIZE, WS_AUTH_PREFIX, WS_SUBPROTOCOL, type ServerEvent } from '@lele/shared';
import { bytes, chunkOf, createEnv, pairPhone, sha, type TestEnv } from './helpers.js';

let env: TestEnv;
let base: string;

beforeEach(async () => {
  env = await createEnv();
  await env.lele.app.listen({ port: 0, host: '127.0.0.1' });
  env.lele.ctx.hub.start(50);
  base = `127.0.0.1:${(env.lele.app.server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await env.close();
});

function connect(token: string | null): Promise<{ ws: WebSocket; events: ServerEvent[] }> {
  return new Promise((resolve, reject) => {
    const protocols = token ? [WS_SUBPROTOCOL, WS_AUTH_PREFIX + token] : [WS_SUBPROTOCOL];
    const ws = new WebSocket(`ws://${base}/ws`, protocols);
    const events: ServerEvent[] = [];
    ws.on('message', (m) => events.push(JSON.parse(String(m))));
    ws.once('open', () => resolve({ ws, events }));
    ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once('error', reject);
  });
}

const waitFor = async (cond: () => boolean, ms = 2000) => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe('WebSocket', () => {
  it('rejects connections without a valid token before upgrading', async () => {
    await expect(connect(null)).rejects.toThrow('HTTP 401');
    await expect(connect('not-a-real-token-at-all-xxxxx')).rejects.toThrow('HTTP 401');
  });

  it('greets, negotiates the subprotocol, and pushes pairing and presence events to the host', async () => {
    const host = await connect(env.hostToken);
    expect(host.ws.protocol).toBe(WS_SUBPROTOCOL);
    await waitFor(() => host.events.some((e) => e.type === 'hello'));

    const phone = await pairPhone(env);
    await waitFor(() => host.events.some((e) => e.type === 'pairing.request'));
    await waitFor(() => host.events.some((e) => e.type === 'pairing.updated'));

    const device = await connect(phone.token);
    await waitFor(() => host.events.some((e) => e.type === 'device.updated' && e.device.online));
    expect(env.lele.ctx.devices.get(phone.deviceId)!.online).toBe(true);

    device.ws.close();
    await waitFor(() => host.events.some((e) => e.type === 'device.updated' && !e.device.online));
    host.ws.close();
  });

  it('drops a revoked device socket', async () => {
    const phone = await pairPhone(env);
    const device = await connect(phone.token);
    const closed = new Promise<number>((r) => device.ws.once('close', (code) => r(code)));
    await env.inject({ as: 'host', method: 'DELETE', url: `/api/devices/${phone.deviceId}` });
    expect(await closed).toBe(4001);
  });

  it('sends a phone only its own transfer events', async () => {
    const a = await pairPhone(env, 'A');
    const b = await pairPhone(env, 'B');
    const wsA = await connect(a.token);
    const wsB = await connect(b.token);
    await env.inject({ as: a.token, method: 'POST', url: '/api/transfers', payload: { name: 'x', size: 5 } });
    await waitFor(() => wsA.events.some((e) => e.type === 'transfer.updated'));
    await new Promise((r) => setTimeout(r, 50));
    expect(wsB.events.some((e) => e.type === 'transfer.updated')).toBe(false);
    const ev = wsA.events.find((e) => e.type === 'transfer.updated');
    expect(ev && ev.type === 'transfer.updated' && ev.transfer.savedPath).toBeNull();
    wsA.ws.close();
    wsB.ws.close();
  });
});

describe('interrupted uploads over a real socket', () => {
  it('discards a chunk cut off mid-stream; the retry then succeeds', async () => {
    const phone = await pairPhone(env);
    const data = bytes(CHUNK_SIZE + 1000);
    const t = (await env.inject({ as: phone.token, method: 'POST', url: '/api/transfers', payload: { name: 'cut.bin', size: data.length } })).json();
    const chunk = chunkOf(data, 0);

    await new Promise<void>((resolve) => {
      const req = http.request({
        host: '127.0.0.1', port: Number(base.split(':')[1]), method: 'PUT', path: `/api/transfers/${t.id}/chunks/0`,
        headers: {
          authorization: `Bearer ${phone.token}`, 'content-type': 'application/octet-stream',
          'content-length': chunk.length, 'x-chunk-sha256': sha(chunk),
        },
      });
      req.on('error', () => resolve());
      req.on('response', () => resolve());
      // Send a third of the chunk, then drop the connection (Wi-Fi drop, Safari suspended...).
      req.write(chunk.subarray(0, Math.floor(chunk.length / 3)), () => setTimeout(() => req.destroy(), 50));
    });
    await new Promise((r) => setTimeout(r, 100));
    const state = (await env.inject({ as: phone.token, url: `/api/transfers/${t.id}` })).json();
    expect(state.chunks).toEqual([]);

    // Retry over HTTP with fetch, like the browser does.
    for (const i of [0, 1]) {
      const c = chunkOf(data, i);
      const r = await fetch(`http://${base}/api/transfers/${t.id}/chunks/${i}`, {
        method: 'PUT', body: c,
        headers: { authorization: `Bearer ${phone.token}`, 'content-type': 'application/octet-stream', 'x-chunk-sha256': sha(c) },
      });
      expect(r.status).toBe(200);
    }
    const done = await fetch(`http://${base}/api/transfers/${t.id}/complete`, { method: 'POST', headers: { authorization: `Bearer ${phone.token}` } });
    expect(((await done.json()) as { sha256: string }).sha256).toBe(sha(data));
  });
});
