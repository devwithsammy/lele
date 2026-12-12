import type { FastifyInstance } from 'fastify';
import { idSchema } from '@lele/shared';
import { z } from 'zod';
import type { AppContext } from '../server/context.js';
import { notFound } from '../utils/errors.js';

export function deviceRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/devices', async (req) => {
    ctx.auth.host(req);
    return ctx.devices.list();
  });

  app.get('/api/devices/me', async (req) => {
    const row = ctx.auth.device(req);
    return ctx.devices.view(row);
  });

  const revoke = (id: string) => {
    if (!ctx.devices.revoke(id)) throw notFound('Unknown device.');
    ctx.hub.disconnectDevice(id);
    ctx.hub.toHost({ type: 'device.removed', id });
    return { ok: true };
  };

  app.delete('/api/devices/me', async (req) => revoke(ctx.auth.device(req).id));

  app.delete('/api/devices/:id', async (req) => {
    ctx.auth.host(req);
    return revoke(z.object({ id: idSchema }).parse(req.params).id);
  });
}
