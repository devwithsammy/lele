import os from 'node:os';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PROTOCOL_VERSION, type ServerIdentity } from '@lele/shared';
import type { AppContext } from '../server/context.js';
import { forbidden } from '../utils/errors.js';

export function systemRoutes(app: FastifyInstance, ctx: AppContext, shutdown: () => void): void {
  // Diagnostic lines from a paired phone's uploader, written to the PC's log so stalls can be traced.
  const diagSchema = z.object({
    event: z.string().max(64),
    detail: z.record(z.string().max(32), z.union([z.string().max(300), z.number(), z.boolean(), z.null()])).optional(),
  });
  app.post('/api/diag', async (req) => {
    const who = ctx.auth.any(req);
    const body = diagSchema.parse(req.body);
    req.log.info({ phone: who.role === 'device' ? who.device.name : who.role, event: body.event, ...body.detail }, 'phone');
    return { ok: true };
  });

  app.get('/api/health', async () => ({ ok: true, version: ctx.config.version, protocolVersion: PROTOCOL_VERSION, time: ctx.now() }));

  app.get('/api/device', async (): Promise<ServerIdentity> => ({
    name: ctx.settings.get().deviceName,
    hostname: os.hostname(),
    platform: process.platform,
    version: ctx.config.version,
    protocolVersion: PROTOCOL_VERSION,
    secure: ctx.config.tls !== null,
  }));

  /** Hands the host token to the PC's own browser. Cross-origin pages cannot read this response (no CORS). */
  app.get('/api/host/session', async (req, reply) => {
    if (!ctx.auth.isLocalHostRequest(req) || req.headers['sec-fetch-site'] === 'cross-site') {
      throw forbidden('The dashboard only opens on the PC running Lele, at http://localhost.');
    }
    reply.header('cache-control', 'no-store');
    return { token: ctx.auth.hostToken };
  });

  app.get('/api/network', async (req) => {
    ctx.auth.host(req);
    return ctx.network.current();
  });

  app.post('/api/host/shutdown', async (req) => {
    ctx.auth.host(req);
    setTimeout(shutdown, 100);
    return { ok: true };
  });
}
