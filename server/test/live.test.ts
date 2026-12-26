import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, mock, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { buildApp } from '../src/app.ts';
import { ballsAfter, type SavedBall } from '../src/balls.ts';
import { noBus, redisBus, type Bus } from '../src/bus.ts';
import { pool } from '../src/db.ts';
import { startEngine } from '../src/engine.ts';
import { Hub } from '../src/hub.ts';
import { migrate } from '../src/migrate.ts';
import { matchOver, newMatch, play, type Innings } from '../src/scorer.ts';
import { attachWebSockets } from '../src/ws.ts';

const ID = 'live-test';
const clear = () => pool.query('DELETE FROM balls WHERE match_id = $1', [ID]);
before(async () => {
  await migrate();
  await pool.query("INSERT INTO matches (id, name, team_a, team_b) VALUES ($1, 't', 'A', 'B') ON CONFLICT DO NOTHING", [ID]);
});
beforeEach(clear);
// A test that fails half way leaves its match and servers running, and the run would never end.
const running = new Set<() => Promise<unknown>>();
afterEach(async () => { for (const stop of running) await stop(); running.clear(); });
after(async () => {
  await clear();
  await pool.query('DELETE FROM matches WHERE id = $1', [ID]);
  await pool.end();
});

const fail = (err: unknown) => { throw err; };
async function until(done: () => boolean, ms = 20_000) {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw new Error('Timed out');
    await sleep(5);
  }
}
/** One whole server: web, WebSocket and hub. */
async function server(bus: Bus = noBus, keep?: number) {
  const hub = new Hub(ID, bus, fail, keep), hubs = new Map([[ID, hub]]);
  const app = buildApp({ hubs });
  await hub.start();
  const sockets = attachWebSockets(app.server, hubs, fail);
  await app.listen({ port: 0, host: '127.0.0.1' });
  const host = `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const close = async () => { if (!running.delete(close)) return; hub.stop(); sockets.close(); await app.close(); bus.close(); };
  running.add(close);
  return { hub, host, get: (path: string) => fetch(`http://${host}${path}`), close };
}
const bowl = (ballMs: number, ...tell: ((b: SavedBall) => void)[]) => {
  const engine = startEngine({ matchId: ID, ballMs, library: async () => [], onBall: (b) => tell.forEach((t) => t(b)), onError: fail });
  running.add(engine.stop);
  return engine;
};

async function fan(host: string, since?: number) {
  const ws = new WebSocket(`ws://${host}/ws?matchId=${ID}${since === undefined ? '' : `&since=${since}`}`);
  const balls: SavedBall[] = [], delays: number[] = [];
  ws.on('message', (data) => {
    const ball = JSON.parse(String(data)) as SavedBall;
    balls.push(ball);
    delays.push(Date.now() - Date.parse(ball.at));
  });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  return { ws, balls, delays, last: () => balls.at(-1)?.seq ?? 0 };
}
/** Exactly the balls after `since`: none missing, none twice, none out of order. */
const checkFrom = (balls: SavedBall[], since: number) => {
  assert.ok(balls.length > 0);
  assert.deepEqual(balls.map((b) => b.seq), balls.map((_, i) => since + 1 + i));
};

test('contract: matches, balls after a seq, and errors', async () => {
  const s = await server();
  const engine = bowl(1, (b) => s.hub.receive(b));
  const watcher = await fan(s.host);
  await until(() => watcher.last() >= 12);
  await engine.stop();

  const { matches } = await (await s.get('/api/matches')).json() as { matches: { id: string }[] };
  assert.ok(matches.some((m) => m.id === 'demo'));
  const { balls } = await (await s.get(`/api/matches/${ID}/balls?since=5`)).json() as { balls: SavedBall[] };
  checkFrom(balls, 5);
  assert.equal(balls[0]!.type, 'ball');
  assert.deepEqual(balls, await ballsAfter(pool, ID, 5));
  const all = await (await s.get(`/api/matches/${ID}/balls`)).json() as { balls: SavedBall[] };
  checkFrom(all.balls, 0);
  assert.equal((await s.get(`/api/matches/${ID}/balls?since=abc`)).status, 400);
  assert.equal((await s.get('/api/matches/nope/balls?since=0')).status, 404);
  assert.equal((await s.get('/api/matches/nope')).status, 404);
  await s.close();
});

test('contract: ask the match', async () => {
  const s = await server();
  const engine = bowl(1, (b) => s.hub.receive(b));
  const watcher = await fan(s.host, 0);
  await until(() => watcher.last() >= 12);
  await engine.stop();
  const ask = (question: unknown, id = ID) => fetch(`http://${s.host}/api/matches/${id}/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question }) });
  const res = await ask('What is the score?');
  assert.equal(res.status, 200);
  const { answer } = await res.json() as { answer: string }, last = watcher.balls.at(-1)!;
  assert.ok(answer.includes(`${last.totalRuns}/${last.totalWickets}`), answer);
  assert.equal((await ask('')).status, 400);
  assert.equal((await ask('x'.repeat(201))).status, 400);
  assert.equal((await ask('score', 'nope')).status, 404);
  assert.equal((await ask('Something only the AI could sort')).status, 503);   // no AI in tests
  let limited = 0;
  for (let i = 0; i < 20; i++) if ((await ask('score')).status === 429) limited++;
  assert.ok(limited > 0, 'one person cannot use up the free AI limit');
  await s.close();
});

test('50 fans get every ball, the same as saved, within a second', async () => {
  const s = await server();
  const fans = await Promise.all(Array.from({ length: 50 }, () => fan(s.host, 0)));
  const engine = bowl(20, (b) => s.hub.receive(b));
  await until(() => fans.every((f) => f.last() >= 60));
  await engine.stop();
  const saved = await ballsAfter(pool, ID, 0);
  for (const f of fans) {
    checkFrom(f.balls, 0);
    assert.deepEqual(f.balls, saved.slice(0, f.balls.length));
    assert.ok(Math.max(...f.delays) < 1000);
  }
  await s.close();
});

test('fans who keep dropping get every missed ball in order, before live ones', async () => {
  const s = await server();
  const engine = bowl(1, (b) => s.hub.receive(b));
  const watcher = await fan(s.host, 0);
  await until(() => watcher.last() >= 1200);   // more than one batch
  await Promise.all(Array.from({ length: 30 }, async (_, i) => {
    let since = i * 23;
    for (let drop = 0; drop < 4; drop++) {
      const f = await fan(s.host, since);
      const target = watcher.last() + 10;
      await until(() => f.last() >= target);
      f.ws.terminate();
      checkFrom(f.balls, since);
      since = f.last();
    }
  }));
  await engine.stop();
  checkFrom(watcher.balls, 0);
  await s.close();
});

test('a new fan starts from live and is not sent the match so far', async () => {
  const s = await server();
  const engine = bowl(5, (b) => s.hub.receive(b));
  const watcher = await fan(s.host, 0);
  await until(() => watcher.last() >= 30);
  const f = await fan(s.host);
  await until(() => f.balls.length >= 5);
  await engine.stop();
  assert.ok(f.balls[0]!.seq > 30);
  checkFrom(f.balls, f.balls[0]!.seq - 1);
  await s.close();
});

test('a scorecard plus the balls after it gives the live score', async () => {
  const s = await server();
  const engine = bowl(2, (b) => s.hub.receive(b));
  const watcher = await fan(s.host, 0);
  await until(() => watcher.last() >= 40);
  const { scorecard } = await (await s.get(`/api/matches/${ID}`)).json() as { scorecard: { seq: number; run: number; innings: Innings[]; intro: NonNullable<SavedBall['intro']>; recent: SavedBall[] } };
  const f = await fan(s.host, scorecard.seq);
  await until(() => f.balls.length >= 20);
  await engine.stop();
  let match = { run: scorecard.run, innings: scorecard.innings };
  for (const ball of f.balls) {
    if (matchOver(match)) match = newMatch(match.run + 1);
    match = play(match, ball).match;
    assert.equal(match.innings.at(-1)!.runs, ball.totalRuns);
    assert.equal(match.innings.at(-1)!.batters.some((b) => b.name === ball.striker), true);
  }
  assert.equal(scorecard.recent.at(-1)!.seq, scorecard.seq);
  assert.equal(scorecard.recent.length, 24);
  assert.ok(scorecard.intro.ground && scorecard.intro.text && scorecard.recent.every((b) => b.headline && b.style));
  await s.close();
});

test('only the newest balls are kept: older ones are left out, and the rest still come in order', async () => {
  const s = await server(noBus, 50);
  const engine = bowl(2, (b) => s.hub.receive(b));
  const watcher = await fan(s.host, 0);
  await until(() => watcher.last() >= 120);
  const { balls } = await (await s.get(`/api/matches/${ID}/balls?since=0`)).json() as { balls: SavedBall[] };
  assert.equal(balls.length, 50);
  checkFrom(balls, balls[0]!.seq - 1);
  const f = await fan(s.host, 3);   // away for too long
  await until(() => f.balls.length >= 60);
  await engine.stop();
  assert.ok(f.balls[0]!.seq > 60);
  checkFrom(f.balls, f.balls[0]!.seq - 1);
  const again = await server(noBus, 50);   // a restart keeps the same number
  assert.equal(((await (await again.get(`/api/matches/${ID}/balls`)).json()) as { balls: SavedBall[] }).balls.length, 50);
  await again.close();
  await s.close();
});

test('a server that bowls does not ask the database for its own balls, and asks again when they stop', async () => {
  const s = await server(), asked = mock.method(pool, 'query');
  const reads = () => asked.mock.calls.filter((c) => String(c.arguments[0]).includes('seq > $2')).length;
  const engine = bowl(100, (b) => s.hub.receive(b));
  const f = await fan(s.host, 0);
  await until(() => f.last() >= 3);
  const before = reads();
  await until(() => f.last() >= 20);
  assert.equal(reads(), before);
  await engine.stop();
  await until(() => reads() > before);   // another server may be bowling now
  mock.restoreAll();
  await s.close();
});

test('balls that arrive with a gap are filled in from the database', async () => {
  const s = await server();
  const f = await fan(s.host, 0);
  const engine = bowl(5, (b) => { if (b.seq % 4 === 0) s.hub.receive(b); });   // three out of four messages lost
  await until(() => f.last() >= 40);
  await engine.stop();
  checkFrom(f.balls, 0);
  await s.close();
});

test('a second server gets every ball through Redis', { skip: !process.env.REDIS_URL }, async () => {
  const busA = redisBus(process.env.REDIS_URL!, fail);
  const a = await server(busA), b = await server(redisBus(process.env.REDIS_URL!, fail));
  await until(() => busA.ready());
  await sleep(200);
  const onA = await fan(a.host, 0), onB = await fan(b.host, 0);
  const engine = bowl(100, (ball) => a.hub.receive(ball), (ball) => busA.publish(ID, ball));
  await until(() => onA.last() >= 25 && onB.last() >= 25);
  await engine.stop();
  checkFrom(onB.balls, 0);
  assert.ok(Math.max(...onB.delays) < 300, `slowest was ${Math.max(...onB.delays)} ms`);   // faster than the 500 ms database check, so it came through Redis
  await a.close();
  await b.close();
});

test('a second server still gets every ball within a second without Redis', async () => {
  const a = await server(), b = await server();
  const f = await fan(b.host, 0);
  const engine = bowl(100, (ball) => a.hub.receive(ball));
  await until(() => f.last() >= 25);
  await engine.stop();
  checkFrom(f.balls, 0);
  assert.ok(Math.max(...f.delays) < 1000);
  await a.close();
  await b.close();
});

test('AI is not needed while every open app is off the screen, but the balls still come', async () => {
  const s = await server();
  assert.equal(s.hub.watched(), false);
  const a = await fan(s.host), b = await fan(s.host);   // b never says anything, like a simple client
  await until(() => s.hub.watched());
  a.ws.send('hidden');
  b.ws.close();
  await until(() => !s.hub.watched());
  const engine = bowl(5, (ball) => s.hub.receive(ball));
  await until(() => a.balls.length >= 5);
  await engine.stop();
  assert.equal(s.hub.watched(), false);
  a.ws.send('visible');
  await until(() => s.hub.watched());
  await s.close();
});

test('bad WebSocket addresses are refused', async () => {
  const s = await server();
  for (const path of ['/ws?matchId=nope', '/ws', `/ws?matchId=${ID}&since=abc`, `/other?matchId=${ID}`]) {
    await assert.rejects(new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://${s.host}${path}`);
      ws.once('open', resolve);
      ws.once('error', reject);
    }), /40[04]/);
  }
  await s.close();
});
