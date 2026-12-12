import type { FastifyInstance } from 'fastify';
import { POLL_SECRET_HEADER, createPairingSchema, idSchema, pairingStatusQuerySchema, verifyPairingSchema } from '@lele/shared';
import { z } from 'zod';
import type { AppContext } from '../server/context.js';
import { normalizeIp } from '../security/addresses.js';
import { AppError, badRequest } from '../utils/errors.js';

export function pairingRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post('/api/pairing/create', async (req) => {
    ctx.auth.host(req);
    const body = createPairingSchema.parse(req.body ?? {});
    const net = ctx.network.current();
    const chosen = body.address ? net.addresses.find((a) => a.address === body.address) : net.primary;
    if (!chosen) {
      throw new AppError(409, 'conflict', body.address
        ? `${body.address} is not an address of this PC any more.`
        : 'This PC has no network connection. Join a Wi-Fi network or turn on Mobile Hotspot.');
    }
    return ctx.pairing.create({ address: chosen.address, port: ctx.config.port, protocol: net.protocol });
  });

  app.post('/api/pairing/verify', { config: { rateLimit: { max: 10, timeWindow: 60_000 } } }, async (req) => {
    const body = verifyPairingSchema.parse(req.body);
    return ctx.pairing.verify(body, normalizeIp(req.ip));
  });

  app.get('/api/pairing/status', { config: { rateLimit: { max: 120, timeWindow: 60_000 } } }, async (req, reply) => {
    const { requestId } = pairingStatusQuerySchema.parse(req.query);
    const secret = req.headers[POLL_SECRET_HEADER];
    if (typeof secret !== 'string' || secret.length < 16) throw badRequest('Missing poll secret.');
    reply.header('cache-control', 'no-store');
    return ctx.pairing.status(requestId, secret);
  });

  app.get('/api/pairing/requests', async (req) => {
    ctx.auth.host(req);
    return ctx.pairing.pendingRequests();
  });

  const params = z.object({ id: idSchema });
  app.post('/api/pairing/requests/:id/approve', async (req) => {
    ctx.auth.host(req);
    return ctx.pairing.approve(params.parse(req.params).id);
  });
  app.post('/api/pairing/requests/:id/reject', async (req) => {
    ctx.auth.host(req);
    return ctx.pairing.reject(params.parse(req.params).id);
  });
}
