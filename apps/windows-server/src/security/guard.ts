import type { FastifyReply, FastifyRequest } from 'fastify';
import { hostFromHeader, isAllowedHostHeader, isPrivateAddress } from './addresses.js';

/**
 * First line of defence, before routing:
 *  - callers must be on loopback or a private/link-local network (never the public internet);
 *  - the Host header must be an IP, localhost or *.local (blocks DNS rebinding from websites in the PC's browser).
 */
export async function networkGuard(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!isPrivateAddress(req.ip)) {
    req.log.warn({ ip: req.ip }, 'rejected request from a non-private address');
    await reply.code(403).send({ error: { code: 'forbidden', message: 'Lele only accepts connections from the local network.' } });
    return;
  }
  if (!isAllowedHostHeader(hostFromHeader(req.headers.host))) {
    await reply.code(403).send({ error: { code: 'forbidden', message: 'Unexpected Host header.' } });
  }
}
