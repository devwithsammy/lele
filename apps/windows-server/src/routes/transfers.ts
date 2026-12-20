import { spawn } from 'node:child_process';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Readable } from 'node:stream';
import {
  CHUNK_HASH_HEADER,
  chunkHashSchema,
  chunkParamsSchema,
  createTransferSchema,
  listTransfersQuerySchema,
  transferParamsSchema,
  type Transfer,
  type TransferWithChunks,
} from '@lele/shared';
import { deviceView, type AppContext } from '../server/context.js';
import type { AuthResult } from '../security/auth.js';
import type { TransferRow } from '../storage/repositories.js';
import { AppError, badRequest, forbidden, notFound } from '../utils/errors.js';

/** Who may see a transfer: the host, or the phone it belongs to. */
function canSee(who: AuthResult, row: TransferRow): boolean {
  return who.role === 'host' || who.device.id === row.device_id;
}

/** Who uploads the bytes: the phone for phone_to_pc, the PC's browser for pc_to_phone. */
function canWrite(who: AuthResult, row: TransferRow): boolean {
  if (row.direction === 'phone_to_pc') return who.role === 'device' && who.device.id === row.device_id;
  return who.role === 'host';
}

function present<T extends Transfer>(who: AuthResult, t: T): T {
  return who.role === 'host' ? t : (deviceView(t) as T);
}

export function transferRoutes(app: FastifyInstance, ctx: AppContext): void {
  const access = (req: FastifyRequest, mode: 'see' | 'write') => {
    const who = ctx.auth.any(req);
    const { id } = transferParamsSchema.parse(req.params);
    let row: TransferRow;
    try {
      row = ctx.transfers.row(id);
    } catch {
      throw notFound('Unknown transfer.');
    }
    if (!canSee(who, row)) throw notFound('Unknown transfer.');
    if (mode === 'write' && !canWrite(who, row)) throw forbidden('Only the sending device can upload this file.');
    return { who, row };
  };

  app.post('/api/transfers', async (req, reply) => {
    const who = ctx.auth.any(req);
    const input = createTransferSchema.parse(req.body);
    let result: TransferWithChunks;
    if (who.role === 'host') {
      if (!input.targetDeviceId) throw badRequest('Choose which phone should receive the file.');
      const target = ctx.devices.get(input.targetDeviceId);
      if (!target) throw notFound('That phone is no longer paired.');
      result = await ctx.transfers.declare(input, { deviceId: target.id, deviceName: target.name, direction: 'pc_to_phone' });
    } else {
      result = await ctx.transfers.declare(input, { deviceId: who.device.id, deviceName: who.device.name, direction: 'phone_to_pc' });
    }
    reply.code(result.chunks.length > 0 || result.status === 'uploading' ? 200 : 201);
    return present(who, result);
  });

  app.get('/api/transfers', async (req) => {
    const who = ctx.auth.any(req);
    const q = listTransfersQuerySchema.parse(req.query);
    const list = ctx.transfers.list({ limit: q.limit, direction: q.direction, deviceId: who.role === 'device' ? who.device.id : undefined });
    return list.map((t) => present(who, t));
  });

  app.get('/api/transfers/:id', async (req) => {
    const { who, row } = access(req, 'see');
    return present(who, ctx.transfers.get(row.id));
  });

  app.put('/api/transfers/:id/chunks/:index', async (req, reply) => {
    const { who } = access(req, 'write');
    const { id, index } = chunkParamsSchema.parse(req.params);
    // The chunk hash is optional: browsers that stream file slices directly don't compute one, and the PC
    // hashes every chunk as it is written either way. When a client does send one, it must match.
    const rawHash = req.headers[CHUNK_HASH_HEADER];
    let expectedSha256: string | null = null;
    if (rawHash !== undefined) {
      const hash = chunkHashSchema.safeParse(String(rawHash).toLowerCase());
      if (!hash.success) throw badRequest(`Invalid ${CHUNK_HASH_HEADER} header.`);
      expectedSha256 = hash.data;
    }
    const len = req.headers['content-length'];
    const body = req.body as Readable | undefined;
    if (!body || typeof (body as Readable).pipe !== 'function') {
      throw new AppError(415, 'bad_request', 'Send chunks as application/octet-stream.');
    }
    const aborted = new AbortController();
    req.raw.once('close', () => {
      if (!req.raw.complete) aborted.abort();
    });
    const started = Date.now();
    req.log.info({ transfer: id, chunk: index, from: req.ip }, 'chunk receiving');
    let result;
    try {
      result = await ctx.transfers.writeChunk(id, index, body, {
        expectedSha256,
        contentLength: len === undefined ? null : Number(len),
        signal: aborted.signal,
      });
    } catch (err) {
      req.log.warn({ transfer: id, chunk: index, ms: Date.now() - started, err: (err as Error).message }, 'chunk failed');
      throw err;
    }
    req.log.info({ transfer: id, chunk: index, ms: Date.now() - started, have: result.receivedChunks, of: result.chunkCount }, 'chunk saved');
    // Close the connection after each chunk reply. iOS Safari otherwise can keep the reply to a large upload
    // "loading" until the connection closes, so the phone never sees the acknowledgement and stalls.
    reply.header('connection', 'close');
    // The phone only needs a short acknowledgement, not the full chunk list, after every chunk.
    return { id: result.id, index, receivedChunks: result.receivedChunks, chunkCount: result.chunkCount, who: who.role };
  });

  app.post('/api/transfers/:id/complete', async (req) => {
    const { who, row } = access(req, 'write');
    return present(who, await ctx.transfers.complete(row.id));
  });

  app.post('/api/transfers/:id/cancel', async (req) => {
    const { who, row } = access(req, 'see');
    return present(who, await ctx.transfers.cancel(row.id));
  });

  /** Opens Explorer with the received file selected (Windows only, host only). */
  app.post('/api/transfers/:id/reveal', async (req) => {
    const { who, row } = access(req, 'see');
    if (who.role !== 'host') throw forbidden();
    if (row.direction !== 'phone_to_pc' || !row.saved_path) throw badRequest('This file is not on the PC.');
    if (process.platform !== 'win32') throw new AppError(501, 'bad_request', 'Show in folder is only available on Windows.');
    const child = spawn('explorer.exe', [`/select,${row.saved_path}`], { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
    return { ok: true };
  });
}
