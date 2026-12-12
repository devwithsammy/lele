import type { FastifyInstance, FastifyRequest } from 'fastify';
import { WS_PATH } from '@lele/shared';
import type { AppContext } from '../server/context.js';
import { wsToken, type AuthResult } from '../security/auth.js';

declare module 'fastify' {
  interface FastifyRequest {
    lelePrincipal?: AuthResult;
  }
}

export function websocketRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get(
    WS_PATH,
    {
      websocket: true,
      // Runs before the upgrade: an unauthenticated client gets a plain 401 and no socket.
      preValidation: async (req: FastifyRequest, reply) => {
        const who = ctx.auth.resolve(req, wsToken(req));
        if (!who) {
          await reply.code(401).send({ error: { code: 'unauthorized', message: 'Not paired.' } });
          return;
        }
        req.lelePrincipal = who;
      },
    },
    (socket, req) => {
      const who = req.lelePrincipal!;
      ctx.hub.add(socket, who.role === 'host' ? { role: 'host' } : { role: 'device', deviceId: who.device.id });
    },
  );
}
