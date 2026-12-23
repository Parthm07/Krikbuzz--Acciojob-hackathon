import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';

const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

export function buildApp(opts: { logger?: boolean } = {}) {
  const app = Fastify({ logger: opts.logger ?? false });

  app.get('/api/health', async () => ({ status: 'ok' }));

  // In production this one service also serves the built web app.
  if (existsSync(webDist)) app.register(fastifyStatic, { root: webDist });

  return app;
}
