/**
 * A page for trying the feed, Ask and moderation by hand. For this computer only, it is not part of the app.
 *   npm run try -w server      then open http://localhost:4000
 * It uses its own database, krikbuzz_try, so the normal one is never touched.
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import type { LibraryBall } from '../src/library.ts';

const url = new URL(process.env.DATABASE_URL!);
const admin = new pg.Client({ connectionString: url.href });
await admin.connect();
if (!(await admin.query("SELECT 1 FROM pg_database WHERE datname = 'krikbuzz_try'")).rowCount) await admin.query('CREATE DATABASE krikbuzz_try');
await admin.end();
url.pathname = '/krikbuzz_try';
process.env.DATABASE_URL = url.href;   // before anything below connects
process.env.PORT = '3000';
delete process.env.REDIS_URL;

const { pool } = await import('../src/db.ts');
const { migrate } = await import('../src/migrate.ts');
const { startEngine } = await import('../src/engine.ts');
const { createAsk, providersFromEnv } = await import('../src/ai/llm.ts');
const { describe } = await import('../src/ai/commentary.ts');
const { newMatch, play } = await import('../src/scorer.ts');
const { moderate } = await import('../src/ai/moderation.ts');
await migrate();
const notFresh: string[] = [];   // every line that was written in advance, so the page can label the others as fresh
for (let id = 1; id <= 74; id++) {
  const text = readFileSync(new URL(`../library/match-${id}.json`, import.meta.url), 'utf8');
  await pool.query('INSERT INTO library (id, balls) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [id, text]);
  let match = newMatch(id);
  for (const saved of JSON.parse(text) as LibraryBall[]) {
    const next = play(match, saved);
    match = next.match;
    notFresh.push(saved.commentary ?? describe(next.ball, match));
  }
}
if (!(await pool.query('SELECT 1 FROM balls LIMIT 1')).rowCount) {
  // Play most of the first match quickly, so there is something to ask about.
  let last = 0;
  const engine = startEngine({ matchId: 'demo', ballMs: 0, onBall: (b) => { last = b.seq; }, onError: console.error });
  while (last < 150) await sleep(5);
  await engine.stop();
}

const ask = createAsk(providersFromEnv(), (err) => console.error(String(err)));
createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks).toString();
  const json = (status: number, text: string) => res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(text);
  try {
    if (req.url === '/') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(readFileSync(new URL('./try.html', import.meta.url)));
    if (req.url === '/saved') return json(200, JSON.stringify(notFresh));
    if (req.url === '/moderate') {
      let aiDown = false;
      const verdict = await moderate(ask, String(JSON.parse(body).text), () => { aiDown = true; });
      return json(200, JSON.stringify({ ...verdict, aiDown }));
    }
    if (req.url?.startsWith('/api/')) {
      const reply = await fetch(`http://127.0.0.1:3000${req.url}`, req.method === 'POST' ? { method: 'POST', headers: { 'content-type': 'application/json' }, body } : {});
      return json(reply.status, await reply.text());
    }
    json(404, '{}');
  } catch (err) { json(500, JSON.stringify({ error: String(err) })); }
}).listen(4000, '127.0.0.1');

await import('../src/index.ts');
console.log('Open http://localhost:4000');
