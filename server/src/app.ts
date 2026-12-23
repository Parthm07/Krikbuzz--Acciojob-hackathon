import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyCompress from '@fastify/compress';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import type { Hub } from './hub.ts';
import { matchRoutes } from './matches.ts';

const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

export function buildApp(opts: { logger?: boolean; hubs?: Map<string, Hub> } = {}) {
  const app = Fastify({ logger: opts.logger ?? false });
  app.register(fastifyCompress, { encodings: ['gzip'] });

  app.register(async (api) => {
    api.get('/api/health', async () => ({ status: 'ok' }));
    await api.register(matchRoutes, { hubs: opts.hubs ?? new Map() });
  });

  // In production this one service also serves the built web app.
  if (existsSync(webDist)) app.register(fastifyStatic, { root: webDist });

  return app;
}
