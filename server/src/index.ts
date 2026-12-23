import { buildApp } from './app.ts';
import { noBus, redisBus } from './bus.ts';
import { pool } from './db.ts';
import { startEngine } from './engine.ts';
import { Hub } from './hub.ts';
import { migrate } from './migrate.ts';
import { attachWebSockets } from './ws.ts';

await migrate();
const hubs = new Map<string, Hub>();
const app = buildApp({ logger: true, hubs });
const onError = (err: unknown) => app.log.error(err);

const bus = process.env.REDIS_URL ? redisBus(process.env.REDIS_URL, onError) : noBus;
const demo = new Hub('demo', bus, onError);
await demo.start();
hubs.set(demo.matchId, demo);
const sockets = attachWebSockets(app.server, hubs, onError);
await app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' });

const engine = startEngine({
  matchId: demo.matchId,
  onBall: (ball) => {
    demo.receive(ball);            // fans on this server
    bus.publish('demo', ball);     // fans on the others
  },
  onError,
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await engine.stop();   // first, so another server takes over straight away
    demo.stop();
    sockets.close();
    await app.close();
    bus.close();
    await pool.end();
    process.exit(0);
  });
}
