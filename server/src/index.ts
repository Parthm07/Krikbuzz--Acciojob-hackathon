import { liveCommentary } from './ai/live.ts';
import { createAsk, providersFromEnv } from './ai/llm.ts';
import { buildApp } from './app.ts';
import { noBus, redisBus } from './bus.ts';
import { pool } from './db.ts';
import { startEngine } from './engine.ts';
import { Hub } from './hub.ts';
import { migrate } from './migrate.ts';
import { attachWebSockets } from './ws.ts';

await migrate();
const hubs = new Map<string, Hub>();
const onError = (err: unknown) => app.log.error(err);
const providers = providersFromEnv();
const app = buildApp({ logger: true, hubs, ask: createAsk(providers, onError), bowlNow: (_, balls) => engine.bowlNow(balls) });

const bus = process.env.REDIS_URL ? redisBus(process.env.REDIS_URL, onError) : noBus;
const demo = new Hub('demo', bus, onError);
await demo.start();
hubs.set(demo.matchId, demo);
const sockets = attachWebSockets(app.server, hubs, onError);
await app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' });

// Groq's small daily limit is kept for fans' questions and chat. Commentary uses the others.
const writer = createAsk(providers.filter((p) => !p.name.startsWith('groq')), onError);

const engine = startEngine({
  matchId: demo.matchId,
  onBall: (ball) => {
    demo.receive(ball);            // fans on this server
    bus.publish('demo', ball);     // fans on the others
  },
  onUpcoming: liveCommentary(writer, () => demo.watched(), onError, (lines, balls) => app.log.info(`AI wrote ${lines} of ${balls} commentary lines`)),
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
