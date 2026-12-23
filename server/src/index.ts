import { buildApp } from './app.ts';
import { pool } from './db.ts';
import { startEngine } from './engine.ts';
import { migrate } from './migrate.ts';

await migrate();
const app = buildApp({ logger: true });
await app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' });
const engine = startEngine({
  matchId: 'demo',
  onBall: (ball) => app.log.debug(ball, 'ball'),
  onError: (err) => app.log.error(err, 'match engine'),
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await engine.stop();
    await app.close();
    await pool.end();
    process.exit(0);
  });
}
