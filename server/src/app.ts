import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyCompress from '@fastify/compress';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { createAsk, type Ask } from './ai/llm.ts';
import { alertRoutes } from './alerts.ts';
import { authRoutes } from './auth.ts';
import { chatRoutes } from './chat.ts';
import { databaseAway } from './db.ts';
import type { Hub } from './hub.ts';
import { matchRoutes } from './matches.ts';
import { predictionRoutes } from './predictions.ts';

const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

/** Tells the browser what this site may do, so that a mistake of ours does less harm. */
const HEADERS = {
  // Only our own code runs, even if somebody got a script onto the page. Older iPhones need the WebSocket address written out.
  'content-security-policy': `default-src 'self'; connect-src 'self' ${process.env.RENDER_EXTERNAL_URL?.replace(/^http/, 'ws') ?? ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
  'x-frame-options': 'DENY',                  // no other site can show ours inside itself and trick a fan into tapping
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'permissions-policy': 'microphone=(self), camera=(), geolocation=()',   // the mic is for voice Ask
  ...(process.env.RENDER && { 'strict-transport-security': 'max-age=31536000' }),   // always https on the live link
};

interface Options {
  logger?: boolean;
  hubs?: Map<string, Hub>;
  ask?: Ask;
  bowlNow?: (matchId: string, balls: number) => boolean;   // for the admin's simulate
}

export function buildApp(opts: Options = {}) {
  // The host puts one proxy in front of us. Trusting only that one stops a fan faking an address to get past a limit.
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: (_, hop) => hop < 1 });
  app.decorateRequest('user', null);
  app.addHook('onRequest', async (_, reply) => { reply.headers(HEADERS); });
  // Every error is { error } in plain words. What really went wrong stays in the log.
  app.setErrorHandler<Error & { statusCode?: number }>((err, req, reply) => {
    const status = err.statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    if (databaseAway(err)) return reply.code(503).header('retry-after', '3').send({ error: 'The server is very busy. Please try again in a moment.' });
    return reply.code(status).send({ error: status >= 500 ? 'Something went wrong. Please try again.' : err.message });
  });
  app.register(fastifyCompress, { encodings: ['gzip'] });

  const hubs = opts.hubs ?? new Map<string, Hub>(), ask = opts.ask ?? createAsk([]);
  app.register(async (api) => {
    api.get('/api/health', async () => ({ status: 'ok' }));
    await api.register(authRoutes);
    await api.register(predictionRoutes, { hubs });
    await api.register(alertRoutes, { hubs });
    await api.register(chatRoutes, { hubs, ask });
    await api.register(matchRoutes, { hubs, ask, bowlNow: opts.bowlNow ?? (() => false) });
  });

  // In production this one service also serves the built web app.
  if (existsSync(webDist)) app.register(fastifyStatic, {
    root: webDist,
    cacheControl: false,
    // The name of a file in assets/ changes whenever its content does, so a browser can keep it for good. The rest is checked on every visit, so an update shows at once.
    setHeaders: (res, path) => { res.header('cache-control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'); },
  });

  return app;
}
