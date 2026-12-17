import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CHUNK_SIZE, PAIRING_TTL_MS } from '@lele/shared';
import { PARTIAL_DIR_NAME } from '../src/transfers/engine.js';
import { bytes, chunkOf, createEnv, pairPhone, putChunk, sha, upload, type TestEnv } from './helpers.js';

let env: TestEnv;
beforeEach(async () => {
  env = await createEnv();
});
afterEach(async () => {
  await env.close();
});

describe('network guard and host session', () => {
  it('rejects public source addresses', async () => {
    const r = await env.lele.app.inject({ url: '/api/health', remoteAddress: '8.8.8.8', headers: { host: '192.168.1.10:8765' } });
    expect(r.statusCode).toBe(403);
  });

  it('rejects DNS-rebinding Host headers', async () => {
    const r = await env.inject({ url: '/api/health', headers: { host: 'attacker.example:8765' } });
    expect(r.statusCode).toBe(403);
  });

  it('only gives the host token to loopback requests addressed to localhost', async () => {
    expect((await env.inject({ url: '/api/host/session' })).json().token).toBe(env.hostToken);
    expect((await env.inject({ as: 'phone', url: '/api/host/session' })).statusCode).toBe(403);
    expect((await env.inject({ url: '/api/host/session', headers: { host: '192.168.1.10:8765' } })).statusCode).toBe(403);
    expect((await env.inject({ url: '/api/host/session', headers: { 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(403);
  });

  it('refuses the host token from another machine', async () => {
    const r = await env.lele.app.inject({
      url: '/api/settings', remoteAddress: '192.168.1.50',
      headers: { host: '192.168.1.10:8765', authorization: `Bearer ${env.hostToken}` },
    });
    expect(r.statusCode).toBe(401);
  });
});

describe('pairing', () => {
  it('pairs with QR token and approval, handing out the device token exactly once', async () => {
    const session = (await env.inject({ as: 'host', method: 'POST', url: '/api/pairing/create', payload: {} })).json();
    expect(session.connectUrl).toBe(`http://192.168.1.10:8765/connect/#s=${session.id}&t=${session.token}`);
    expect(session.qrSvg).toContain('<svg');

    const v = await env.inject({ as: 'phone', method: 'POST', url: '/api/pairing/verify', payload: { sessionId: session.id, token: session.token, deviceName: 'iPhone', platform: 'iOS' } });
    expect(v.statusCode).toBe(200);
    const { requestId, pollSecret, status } = v.json();
    expect(status).toBe('pending');

    const poll = () => env.inject({ as: 'phone', url: `/api/pairing/status?requestId=${requestId}`, headers: { 'x-poll-secret': pollSecret } });
    expect((await poll()).json().status).toBe('pending');
    expect((await env.inject({ as: 'host', url: '/api/pairing/requests' })).json()).toHaveLength(1);

    await env.inject({ as: 'host', method: 'POST', url: `/api/pairing/requests/${requestId}/approve` });
    const approved = (await poll()).json();
    expect(approved.status).toBe('approved');
    expect(approved.deviceToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await poll()).statusCode).toBe(404); // token not handed out twice

    const me = await env.inject({ as: approved.deviceToken, url: '/api/devices/me' });
    expect(me.json()).toMatchObject({ name: 'iPhone', ip: '192.168.1.50' });
  });

  it('rejects a wrong token, then a reused session', async () => {
    const s = (await env.inject({ as: 'host', method: 'POST', url: '/api/pairing/create', payload: {} })).json();
    const bad = await env.inject({ as: 'phone', method: 'POST', url: '/api/pairing/verify', payload: { sessionId: s.id, token: 'x'.repeat(43), deviceName: 'p' } });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('pairing_invalid');
    const ok = await env.inject({ as: 'phone', method: 'POST', url: '/api/pairing/verify', payload: { sessionId: s.id, token: s.token, deviceName: 'p' } });
    expect(ok.statusCode).toBe(200);
    const reused = await env.inject({ as: 'phone', method: 'POST', url: '/api/pairing/verify', payload: { sessionId: s.id, token: s.token, deviceName: 'p' } });
    expect(reused.statusCode).toBe(410);
  });

  it('expires sessions after the TTL', async () => {
    const s = (await env.inject({ as: 'host', method: 'POST', url: '/api/pairing/create', payload: {} })).json();
    env.clock.now += PAIRING_TTL_MS + 1;
    const r = await env.inject({ as: 'phone', method: 'POST', url: '/api/pairing/verify', payload: { sessionId: s.id, token: s.token, deviceName: 'p' } });
    expect(r.statusCode).toBe(410);
    expect(r.json().error.code).toBe('pairing_expired');
  });

  it('invalidates the previous QR when a new one is created', async () => {
    const first = (await env.inject({ as: 'host', method: 'POST', url: '/api/pairing/create', payload: {} })).json();
    await env.inject({ as: 'host', method: 'POST', url: '/api/pairing/create', payload: {} });
    const r = await env.inject({ as: 'phone', method: 'POST', url: '/api/pairing/verify', payload: { sessionId: first.id, token: first.token, deviceName: 'p' } });
    expect(r.statusCode).toBe(410);
  });

  it('accepts the typed code in any case, with look-alike characters', async () => {
    const s = (await env.inject({ as: 'host', method: 'POST', url: '/api/pairing/create', payload: {} })).json();
    const typed = s.code.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l');
    const r = await env.inject({ as: 'phone', method: 'POST', url: '/api/pairing/verify', payload: { code: typed, deviceName: 'p' } });
    expect(r.statusCode).toBe(200);
  });

  it('rate limits code guessing', async () => {
    await env.inject({ as: 'host', method: 'POST', url: '/api/pairing/create', payload: {} });
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      codes.push((await env.inject({ as: 'phone', method: 'POST', url: '/api/pairing/verify', payload: { code: '0000-0000', deviceName: 'p' } })).statusCode);
    }
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
  });

  it('a rejected request never yields a token', async () => {
    const s = (await env.inject({ as: 'host', method: 'POST', url: '/api/pairing/create', payload: {} })).json();
    const { requestId, pollSecret } = (await env.inject({ as: 'phone', method: 'POST', url: '/api/pairing/verify', payload: { sessionId: s.id, token: s.token, deviceName: 'p' } })).json();
    await env.inject({ as: 'host', method: 'POST', url: `/api/pairing/requests/${requestId}/reject` });
    const st = (await env.inject({ as: 'phone', url: `/api/pairing/status?requestId=${requestId}`, headers: { 'x-poll-secret': pollSecret } })).json();
    expect(st).toEqual({ status: 'rejected' });
  });
});

describe('authorization', () => {
  it('requires a token for API calls', async () => {
    expect((await env.inject({ as: 'phone', url: '/api/transfers' })).statusCode).toBe(401);
    expect((await env.inject({ as: 'phone', method: 'POST', url: '/api/transfers', payload: { name: 'a', size: 1 } })).statusCode).toBe(401);
    expect((await env.inject({ as: 'garbage-token-xxxxxxxxxxxxxxxx', url: '/api/transfers' })).statusCode).toBe(401);
  });

  it('keeps phones away from host endpoints and other phones\' files', async () => {
    const a = await pairPhone(env, 'A');
    const b = await pairPhone(env, 'B');
    expect((await env.inject({ as: a.token, url: '/api/settings' })).statusCode).toBe(403);
    expect((await env.inject({ as: a.token, method: 'POST', url: '/api/pairing/create', payload: {} })).statusCode).toBe(403);
    const t = (await env.inject({ as: a.token, method: 'POST', url: '/api/transfers', payload: { name: 'x.bin', size: 10 } })).json();
    expect(t.savedPath).toBeNull();
    expect((await env.inject({ as: b.token, url: `/api/transfers/${t.id}` })).statusCode).toBe(404);
    expect((await putChunk(env, b.token, t.id, bytes(10), 0)).statusCode).toBe(404);
  });

  it('expires idle device sessions and supports revocation', async () => {
    const a = await pairPhone(env);
    env.clock.now += 13 * 3_600_000;
    expect((await env.inject({ as: a.token, url: '/api/devices/me' })).statusCode).toBe(401);
    const b = await pairPhone(env);
    await env.inject({ as: 'host', method: 'DELETE', url: `/api/devices/${b.deviceId}` });
    expect((await env.inject({ as: b.token, url: '/api/devices/me' })).statusCode).toBe(401);
  });
});

describe('phone -> PC transfers', () => {
  let phone: { token: string; deviceId: string };
  beforeEach(async () => {
    phone = await pairPhone(env);
  });

  it('streams a multi-chunk file to disk and verifies it', async () => {
    const data = bytes(CHUNK_SIZE * 2 + 12345);
    const { declared, complete } = await upload(env, phone.token, 'IMG_0001.MOV', data);
    expect(declared.json().chunkCount).toBe(3);
    expect(complete.statusCode).toBe(200);
    const done = complete.json();
    expect(done.status).toBe('completed');
    expect(done.sha256).toBe(sha(data));
    const hostView = (await env.inject({ as: 'host', url: `/api/transfers/${done.id}` })).json();
    expect(hostView.savedPath).toBe(path.join(env.downloadDir, 'IMG_0001.MOV'));
    expect(fs.readFileSync(hostView.savedPath).equals(data)).toBe(true);
    expect(fs.readdirSync(path.join(env.downloadDir, PARTIAL_DIR_NAME))).toEqual([]);
  });

  it('handles empty files', async () => {
    const { complete } = await upload(env, phone.token, 'empty.txt', Buffer.alloc(0));
    expect(complete.json().status).toBe('completed');
    expect(fs.statSync(path.join(env.downloadDir, 'empty.txt')).size).toBe(0);
  });

  it('never overwrites: duplicate names get a suffix', async () => {
    fs.mkdirSync(env.downloadDir, { recursive: true });
    fs.writeFileSync(path.join(env.downloadDir, 'notes.txt'), 'original');
    await upload(env, phone.token, 'notes.txt', Buffer.from('one'), { lastModified: 1 });
    await upload(env, phone.token, 'notes.txt', Buffer.from('two'), { lastModified: 2 });
    expect(fs.readFileSync(path.join(env.downloadDir, 'notes.txt'), 'utf8')).toBe('original');
    expect(fs.readFileSync(path.join(env.downloadDir, 'notes (1).txt'), 'utf8')).toBe('one');
    expect(fs.readFileSync(path.join(env.downloadDir, 'notes (2).txt'), 'utf8')).toBe('two');
  });

  it('keeps hostile file names inside the download folder', async () => {
    for (const name of ['../../escape.txt', '..\\..\\escape2.txt', 'CON', 'a/b/c.txt', '/etc/passwd']) {
      const { complete } = await upload(env, phone.token, name, Buffer.from(name));
      expect(complete.statusCode).toBe(200);
    }
    const files = fs.readdirSync(env.downloadDir).filter((f) => f !== PARTIAL_DIR_NAME).sort();
    expect(files).toEqual(['_CON', 'c.txt', 'escape.txt', 'escape2.txt', 'passwd']);
    expect(fs.existsSync(path.join(env.root, 'escape.txt'))).toBe(false);
  });

  it('rejects a chunk whose SHA-256 does not match, and does not count it', async () => {
    const data = bytes(1000);
    const t = (await env.inject({ as: phone.token, method: 'POST', url: '/api/transfers', payload: { name: 'a.bin', size: 1000 } })).json();
    const r = await putChunk(env, phone.token, t.id, data, 0, '0'.repeat(64));
    expect(r.statusCode).toBe(422);
    expect(r.json().error.code).toBe('hash_mismatch');
    expect((await env.inject({ as: phone.token, url: `/api/transfers/${t.id}` })).json().chunks).toEqual([]);
    const c = await env.inject({ as: phone.token, method: 'POST', url: `/api/transfers/${t.id}/complete` });
    expect(c.statusCode).toBe(409);
    expect(c.json().error.code).toBe('incomplete');
  });

  it('rejects chunks of the wrong length or index', async () => {
    const t = (await env.inject({ as: phone.token, method: 'POST', url: '/api/transfers', payload: { name: 'a.bin', size: 1000 } })).json();
    const short = Buffer.alloc(999);
    const r = await env.inject({ as: phone.token, method: 'PUT', url: `/api/transfers/${t.id}/chunks/0`, headers: { 'content-type': 'application/octet-stream', 'x-chunk-sha256': sha(short) }, payload: short });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe('length_mismatch');
    const oob = await env.inject({ as: phone.token, method: 'PUT', url: `/api/transfers/${t.id}/chunks/5`, headers: { 'content-type': 'application/octet-stream', 'x-chunk-sha256': sha(short) }, payload: short });
    expect(oob.statusCode).toBe(400);
  });

  it('enforces the size limit and the receiving switch', async () => {
    await env.inject({ as: 'host', method: 'PATCH', url: '/api/settings', payload: { maxFileSizeBytes: 2 * 1024 * 1024 } });
    const big = await env.inject({ as: phone.token, method: 'POST', url: '/api/transfers', payload: { name: 'big', size: 3 * 1024 * 1024 } });
    expect(big.statusCode).toBe(413);
    await env.inject({ as: 'host', method: 'PATCH', url: '/api/settings', payload: { acceptIncoming: false } });
    const off = await env.inject({ as: phone.token, method: 'POST', url: '/api/transfers', payload: { name: 'small', size: 1 } });
    expect(off.statusCode).toBe(403);
    expect(off.json().error.code).toBe('not_accepting');
  });

  it('cancels: deletes the partial file and refuses further chunks', async () => {
    const data = bytes(CHUNK_SIZE + 10);
    const t = (await env.inject({ as: phone.token, method: 'POST', url: '/api/transfers', payload: { name: 'c.bin', size: data.length } })).json();
    await putChunk(env, phone.token, t.id, data, 0);
    const partials = () => fs.readdirSync(path.join(env.downloadDir, PARTIAL_DIR_NAME));
    expect(partials()).toHaveLength(1);
    const c = await env.inject({ as: 'host', method: 'POST', url: `/api/transfers/${t.id}/cancel` });
    expect(c.json().status).toBe('cancelled');
    expect(partials()).toHaveLength(0);
    expect((await putChunk(env, phone.token, t.id, data, 1)).statusCode).toBe(410);
  });

  it('resumes: declaring the same file again returns the chunks already received', async () => {
    const data = bytes(CHUNK_SIZE * 3);
    const first = (await env.inject({ as: phone.token, method: 'POST', url: '/api/transfers', payload: { name: 'v.mov', size: data.length, lastModified: 42 } })).json();
    await putChunk(env, phone.token, first.id, data, 0);
    await putChunk(env, phone.token, first.id, data, 2);
    const again = (await env.inject({ as: phone.token, method: 'POST', url: '/api/transfers', payload: { name: 'v.mov', size: data.length, lastModified: 42 } })).json();
    expect(again.id).toBe(first.id);
    expect(again.chunks).toEqual([0, 2]);
    await putChunk(env, phone.token, first.id, data, 1);
    const done = (await env.inject({ as: phone.token, method: 'POST', url: `/api/transfers/${first.id}/complete` })).json();
    expect(done.sha256).toBe(sha(data));
  });

  it('detects on-disk corruption at completion and asks for the chunk again', async () => {
    const data = bytes(CHUNK_SIZE + 100);
    const t = (await env.inject({ as: phone.token, method: 'POST', url: '/api/transfers', payload: { name: 'd.bin', size: data.length } })).json();
    await putChunk(env, phone.token, t.id, data, 0);
    await putChunk(env, phone.token, t.id, data, 1);
    const partial = env.lele.ctx.transfers.row(t.id).partial_path!;
    const fd = fs.openSync(partial, 'r+');
    fs.writeSync(fd, Buffer.from([0xff, 0xff]), 0, 2, CHUNK_SIZE + 5);
    fs.closeSync(fd);
    const c = await env.inject({ as: phone.token, method: 'POST', url: `/api/transfers/${t.id}/complete` });
    expect(c.statusCode).toBe(409);
    expect(c.json().error.details.missing).toEqual([1]);
    await putChunk(env, phone.token, t.id, data, 1);
    const ok = await env.inject({ as: phone.token, method: 'POST', url: `/api/transfers/${t.id}/complete` });
    expect(ok.json().sha256).toBe(sha(data));
  });

  it('expires abandoned uploads and removes their partial files', async () => {
    const t = (await env.inject({ as: phone.token, method: 'POST', url: '/api/transfers', payload: { name: 'z.bin', size: 10 } })).json();
    env.clock.now += 25 * 3_600_000;
    expect(await env.lele.ctx.transfers.sweep()).toBe(1);
    expect(env.lele.ctx.transfers.row(t.id).status).toBe('expired');
    expect(fs.readdirSync(path.join(env.downloadDir, PARTIAL_DIR_NAME))).toEqual([]);
  });
});

describe('session recovery across a server restart', () => {
  it('continues an interrupted upload after the server restarts', async () => {
    const phone = await pairPhone(env);
    const data = bytes(CHUNK_SIZE * 2 + 1);
    const t = (await env.inject({ as: phone.token, method: 'POST', url: '/api/transfers', payload: { name: 'r.bin', size: data.length } })).json();
    await putChunk(env, phone.token, t.id, data, 0);
    const root = env.root;
    const clock = env.clock;
    await env.close();

    // An orphan .part file left by a crash is removed on startup.
    const orphan = path.join(root, 'downloads', PARTIAL_DIR_NAME, 'orphan.part');
    fs.writeFileSync(orphan, 'x');

    env = await createEnv({ root, clock });
    env.lele.ctx.startBackground();
    await new Promise((r) => setTimeout(r, 100));
    expect(fs.existsSync(orphan)).toBe(false);

    const state = (await env.inject({ as: phone.token, url: `/api/transfers/${t.id}` })).json();
    expect(state.chunks).toEqual([0]);
    await putChunk(env, phone.token, t.id, data, 1);
    await putChunk(env, phone.token, t.id, data, 2);
    const done = (await env.inject({ as: phone.token, method: 'POST', url: `/api/transfers/${t.id}/complete` })).json();
    expect(done.sha256).toBe(sha(data));
  });
});

describe('PC -> phone transfers', () => {
  it('uploads to the outbox, then the phone downloads with a ticket (and Range)', async () => {
    const phone = await pairPhone(env);
    const data = bytes(CHUNK_SIZE + 5000, 7);
    const noTarget = await env.inject({ as: 'host', method: 'POST', url: '/api/transfers', payload: { name: 'deck.pdf', size: data.length } });
    expect(noTarget.statusCode).toBe(400);

    const { complete } = await upload(env, 'host', 'deck.pdf', data, { targetDeviceId: phone.deviceId, mimeType: 'application/pdf' });
    const t = complete.json();
    expect(t.status).toBe('ready');
    expect(t.direction).toBe('pc_to_phone');

    // The phone sees it, without any PC path.
    const list = (await env.inject({ as: phone.token, url: '/api/transfers' })).json();
    expect(list[0]).toMatchObject({ id: t.id, status: 'ready', savedPath: null });

    // Phones cannot upload chunks into the PC's outgoing transfer.
    expect((await putChunk(env, phone.token, t.id, data, 0)).statusCode).toBe(403);

    const { url } = (await env.inject({ as: phone.token, method: 'POST', url: `/api/files/${t.id}/ticket` })).json();
    expect(url).toMatch(/^\/api\/files\/[a-f0-9]+\/download\?ticket=/);

    const partial = await env.inject({ as: 'phone', url, headers: { range: 'bytes=100-199' } });
    expect(partial.statusCode).toBe(206);
    expect(partial.headers['content-range']).toBe(`bytes 100-199/${data.length}`);
    expect(partial.rawPayload.equals(data.subarray(100, 200))).toBe(true);

    const full = await env.inject({ as: 'phone', url });
    expect(full.statusCode).toBe(200);
    expect(full.headers['content-disposition']).toContain('attachment');
    expect(full.headers['x-content-sha256']).toBe(sha(data));
    expect(full.rawPayload.equals(data)).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(env.lele.ctx.transfers.row(t.id).status).toBe('completed');

    // Wrong ticket, wrong file
    expect((await env.inject({ as: 'phone', url: `/api/files/${t.id}/download?ticket=${'a'.repeat(32)}` })).statusCode).toBe(403);
    // Ticket expires
    env.clock.now += 6 * 60_000;
    expect((await env.inject({ as: 'phone', url })).statusCode).toBe(403);
  });

  it('removing a phone kills its download links at once', async () => {
    const phone = await pairPhone(env);
    const { complete } = await upload(env, 'host', 'x.txt', Buffer.from('hi'), { targetDeviceId: phone.deviceId });
    const { url } = (await env.inject({ as: phone.token, method: 'POST', url: `/api/files/${complete.json().id}/ticket` })).json();
    expect((await env.inject({ as: 'phone', url })).statusCode).toBe(200);
    await env.inject({ as: 'host', method: 'DELETE', url: `/api/devices/${phone.deviceId}` });
    expect((await env.inject({ as: 'phone', url })).statusCode).toBe(403);
  });

  it('a phone cannot fetch a file meant for another phone', async () => {
    const a = await pairPhone(env, 'A');
    const b = await pairPhone(env, 'B');
    const { complete } = await upload(env, 'host', 'x.txt', Buffer.from('hi'), { targetDeviceId: a.deviceId });
    const id = complete.json().id;
    expect((await env.inject({ as: b.token, method: 'POST', url: `/api/files/${id}/ticket` })).statusCode).toBe(404);
  });
});

describe('settings', () => {
  it('validates the download folder', async () => {
    const rel = await env.inject({ as: 'host', method: 'PATCH', url: '/api/settings', payload: { downloadDir: 'relative/path' } });
    expect(rel.statusCode).toBe(400);
    const dir = path.join(env.root, 'elsewhere');
    const ok = await env.inject({ as: 'host', method: 'PATCH', url: '/api/settings', payload: { downloadDir: dir } });
    expect(ok.json().downloadDir).toBe(dir);
    expect(fs.existsSync(dir)).toBe(true);
  });
});
