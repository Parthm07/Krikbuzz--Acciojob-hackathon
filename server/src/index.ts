import { buildApp } from './app.ts';
import { pool } from './db.ts';
import { migrate } from './migrate.ts';

await migrate();
const app = buildApp({ logger: true });
await app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  });
}
