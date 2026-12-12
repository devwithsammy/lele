import type { FastifyInstance } from 'fastify';
import { settingsPatchSchema } from '@lele/shared';
import type { AppContext } from '../server/context.js';

export function settingsRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/settings', async (req) => {
    ctx.auth.host(req);
    return ctx.settings.get();
  });

  app.patch('/api/settings', async (req) => {
    ctx.auth.host(req);
    return ctx.settings.update(settingsPatchSchema.parse(req.body));
  });
}
