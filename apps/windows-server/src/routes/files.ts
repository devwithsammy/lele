import fs from 'node:fs';
import { PassThrough } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { CONTENT_HASH_HEADER, transferParamsSchema } from '@lele/shared';
import { z } from 'zod';
import type { AppContext } from '../server/context.js';
import { AppError, forbidden, gone, notFound } from '../utils/errors.js';

/** RFC 6266 Content-Disposition with an ASCII fallback and the UTF-8 name. */
export function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** Parses a single "bytes=a-b" range. Returns null for no/unsupported ranges, 'invalid' for unsatisfiable ones. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, a, b] = m;
  if (a === '' && b === '') return 'invalid';
  let start: number;
  let end: number;
  if (a === '') {
    const suffix = Number(b);
    if (suffix === 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(a);
    end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  }
  if (start > end || start >= size) return 'invalid';
  return { start, end };
}

export function fileRoutes(app: FastifyInstance, ctx: AppContext): void {
  const downloadable = (status: string) => status === 'ready' || status === 'completed' || status === 'downloading';

  /** Exchange the bearer token for a short-lived ticket, because Safari downloads cannot send headers. */
  app.post('/api/files/:id/ticket', async (req) => {
    const device = ctx.auth.device(req);
    const { id } = transferParamsSchema.parse(req.params);
    const row = ctx.transfers.row(id);
    if (row.device_id !== device.id || row.direction !== 'pc_to_phone') throw notFound('Unknown file.');
    if (!downloadable(row.status) || !row.saved_path) throw gone('This file is no longer available. Ask the PC to send it again.');
    const { ticket, expiresAt } = ctx.tickets.issue(id, device.id);
    return { url: `/api/files/${id}/download?ticket=${ticket}`, expiresAt };
  });

  app.get(
    '/api/files/:id/download',
    { exposeHeadRoute: false },
    async (req, reply) => {
      const { id } = transferParamsSchema.parse(req.params);
      const { ticket } = z.object({ ticket: z.string().min(16).max(64) }).parse(req.query);
      const issued = ctx.tickets.check(ticket, id);
      // A removed phone's links stop working at once, not when the ticket runs out.
      if (!issued || !ctx.devices.get(issued.deviceId)) throw forbidden('This download link has expired. Tap Save again.');
      const row = ctx.transfers.row(id);
      if (!downloadable(row.status) || !row.saved_path) throw gone('This file is no longer available.');

      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(row.saved_path);
      } catch {
        throw gone('This file is no longer available.');
      }
      const size = stat.size;
      const range = parseRange(req.headers.range, size);
      if (range === 'invalid') {
        reply.header('content-range', `bytes */${size}`);
        throw new AppError(416, 'bad_request', 'Requested range not satisfiable.');
      }
      const start = range?.start ?? 0;
      const end = range?.end ?? size - 1;

      reply
        .header('content-type', row.mime_type || 'application/octet-stream')
        .header('content-disposition', contentDisposition(row.name))
        .header('accept-ranges', 'bytes')
        .header('cache-control', 'no-store')
        .header('content-length', String(size === 0 ? 0 : end - start + 1));
      if (row.sha256) reply.header(CONTENT_HASH_HEADER, row.sha256);
      if (range) reply.code(206).header('content-range', `bytes ${start}-${end}/${size}`);
      if (size === 0) {
        ctx.transfers.downloadFinished(id, true);
        return reply.send('');
      }

      ctx.transfers.markDownloading(id);
      let sent = start;
      const counter = new PassThrough();
      counter.on('data', (b: Buffer) => {
        sent += b.byteLength;
        ctx.transfers.downloadProgress(id, sent);
      });
      const source = fs.createReadStream(row.saved_path, { start, end, highWaterMark: 1024 * 1024 });
      source.on('error', (err) => counter.destroy(err));
      source.pipe(counter);
      reply.raw.once('close', () => {
        source.destroy();
        const finished = reply.raw.writableFinished && end === size - 1 && sent >= size;
        ctx.transfers.downloadFinished(id, finished);
      });
      return reply.send(counter);
    },
  );
}
