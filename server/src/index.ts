import { sendAlerts } from './alerts.ts';
import { liveCommentary } from './ai/live.ts';
import { createAsk, providersFromEnv } from './ai/llm.ts';
import { buildApp } from './app.ts';
import { noBus, redisBus } from './bus.ts';
import { pool } from './db.ts';
import { startEngine } from './engine.ts';
import { Hub } from './hub.ts';
import { keepLines } from './library.ts';
import { migrate } from './migrate.ts';
import { overEnds } from './over-rules.ts';
import { scorePredictions, tableNews } from './predictions.ts';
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

/** Scores the over that has just ended and shows everyone the new table. The match does not wait for it. */
async function endOver(run: number) {
  if (!await scorePredictions('demo', run)) return;
  demo.share(await tableNews('demo'));
}

const engine = startEngine({
  matchId: demo.matchId,
  onBall: (ball) => {
    demo.receive(ball);            // fans on this server
    bus.publish('demo', ball);     // fans on the others
    if (ball.wicket) sendAlerts('demo', ball, onError).catch(onError);   // phones that are not looking
    if (overEnds(ball)) endOver(ball.run).catch(onError);
  },
  onUpcoming: liveCommentary(writer, () => demo.watched(), onError, (written, asked) => {
    app.log.info(`AI wrote ${written.length} of ${asked} commentary lines`);
    keepLines(pool, written).catch(onError);   // for the next time this match is played
  }),
  onError,
});

// Render's free plan stops a server that nobody has called for 15 minutes, and fans who only watch send nothing.
const address = process.env.RENDER_EXTERNAL_URL;
if (address) setInterval(() => { fetch(`${address}/api/health`).catch(onError); }, 10 * 60_000).unref();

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
