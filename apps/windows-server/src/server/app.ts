import fs from 'node:fs';
import path from 'node:path';
import Fastify, { LogController, type FastifyError, type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { WS_SUBPROTOCOL } from '@lele/shared';
import { ZodError } from 'zod';
import type { ServerConfig } from '../config.js';
import { deviceRoutes } from '../routes/devices.js';
import { fileRoutes } from '../routes/files.js';
import { pairingRoutes } from '../routes/pairing.js';
import { settingsRoutes } from '../routes/settings.js';
import { systemRoutes } from '../routes/system.js';
import { transferRoutes } from '../routes/transfers.js';
import { isLoopback } from '../security/addresses.js';
import { networkGuard } from '../security/guard.js';
import { AppError } from '../utils/errors.js';
import { websocketRoutes } from '../websocket/routes.js';
import { createContext, type AppContext, type ContextOptions } from './context.js';

const CSP = [
  "default-src 'self'",
  // Next.js static export inlines small bootstrap scripts.
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self' ws: wss:",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

export interface LeleApp {
  app: FastifyInstance;
  ctx: AppContext;
  close(): Promise<void>;
}

export async function buildApp(config: ServerConfig, opts: ContextOptions & { onShutdown?: () => void } = {}): Promise<LeleApp> {
  const app = Fastify({
    logger: {
      level: config.logLevel,
      // Never log query strings: download tickets live there.
      serializers: {
        req: (req) => ({ method: req.method, url: String(req.url).split('?')[0], remoteAddress: req.ip }),
      },
    },
    logController: new LogController({ disableRequestLogging: true }),
    trustProxy: false,
    bodyLimit: 1024 * 1024,
    ...(config.tls ? { https: { cert: config.tls.cert, key: config.tls.key } } : {}),
  });

  const ctx = await createContext(config, app.log, opts);

  // Chunk bodies are streamed straight to disk; hand the raw stream to the route.
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));

  app.addHook('onRequest', networkGuard);
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
    if (!req.url.startsWith('/api/')) reply.header('content-security-policy', CSP);
    return payload;
  });

  app.setErrorHandler((err: FastifyError | AppError | ZodError, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: { code: 'bad_request', message: 'Invalid request.', details: err.issues } });
    }
    const status = (err as FastifyError).statusCode ?? 500;
    if (status === 429) {
      return reply.code(429).send({ error: { code: 'rate_limited', message: 'Too many requests. Wait a moment and try again.' } });
    }
    if (status >= 500) req.log.error({ err }, 'request failed');
    const code = status === 413 ? 'payload_too_large' : status === 415 ? 'bad_request' : status >= 500 ? 'internal' : 'bad_request';
    return reply.code(status).send({ error: { code, message: status >= 500 ? 'Something went wrong on the PC.' : err.message } });
  });

  await app.register(rateLimit, {
    global: true,
    max: 1200,
    timeWindow: 60_000,
    // The PC's own browser is trusted and may upload large outbox files quickly.
    allowList: (req) => isLoopback(req.ip),
  });

  await app.register(websocket, {
    options: {
      maxPayload: 64 * 1024,
      handleProtocols: (protocols: Set<string>) => (protocols.has(WS_SUBPROTOCOL) ? WS_SUBPROTOCOL : false),
    },
  });

  let closing: Promise<void> | null = null;
  const close = () => {
    closing ??= (async () => {
      await ctx.stopBackground();
      await app.close();
      ctx.db.close();
    })();
    return closing;
  };

  systemRoutes(app, ctx, () => {
    if (opts.onShutdown) opts.onShutdown();
    else void close();
  });
  pairingRoutes(app, ctx);
  deviceRoutes(app, ctx);
  transferRoutes(app, ctx);
  fileRoutes(app, ctx);
  settingsRoutes(app, ctx);
  websocketRoutes(app, ctx);

  const webDir = config.webDir;
  if (webDir) {
    await app.register(fastifyStatic, { root: webDir, prefix: '/', redirect: true, index: ['index.html'], cacheControl: false });
    const notFoundPage = path.join(webDir, '404.html');
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: { code: 'not_found', message: 'No such endpoint.' } });
      if (fs.existsSync(notFoundPage)) return reply.code(404).type('text/html').send(fs.createReadStream(notFoundPage));
      return reply.code(404).send('Not found');
    });
  } else {
    app.get('/', async (_req, reply) =>
      reply
        .type('text/html')
        .send('<!doctype html><meta charset="utf-8"><title>Lele</title><body style="font-family:system-ui;padding:3rem">' +
          '<h1>Lele server is running</h1><p>The web app has not been built yet. Run <code>npm run build</code> in the Lele folder, then restart.</p>'),
    );
    app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: { code: 'not_found', message: 'Not found.' } }));
  }

  return { app, ctx, close };
}
