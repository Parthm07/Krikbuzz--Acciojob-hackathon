import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { saveBall, type SavedBall } from '../src/balls.ts';
import { noBus } from '../src/bus.ts';
import { pool } from '../src/db.ts';
import { Hub } from '../src/hub.ts';
import { migrate } from '../src/migrate.ts';
import { bucketOf, nextOver, overEnds, pointsFor } from '../src/over-rules.ts';
import { forgetTable, scorePredictions, type Pick, type Standing } from '../src/predictions.ts';
import { matchOver, newMatch, play, type Ball, type Match, type Outcome } from '../src/scorer.ts';
import { randomOutcome, type Detail } from '../src/simulator.ts';

const ID = 'predict-test';
const clear = async () => { for (const t of ['predictions', 'balls']) await pool.query(`DELETE FROM ${t} WHERE match_id = $1`, [ID]); };
const clearUsers = () => pool.query("DELETE FROM users WHERE email LIKE '%@predict-test.example'");
let hub = new Hub(ID, noBus, () => {});
const hubs = new Map([[ID, hub]]), app = buildApp({ hubs });
const tokens: Record<string, string> = {};
before(async () => {
  await migrate();
  await clearUsers();
  await pool.query("INSERT INTO matches (id, name, team_a, team_b) VALUES ($1, 't', 'A', 'B') ON CONFLICT DO NOTHING", [ID]);
  for (const name of ['asha', 'ravi', 'meera']) tokens[name] = (await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: `${name}@predict-test.example`, password: 'a long password', name } })).json().token;
});
after(async () => { await clear(); await clearUsers(); await pool.query('DELETE FROM matches WHERE id = $1', [ID]); await app.close(); await pool.end(); });

let match: Match, seq = 0;
beforeEach(async () => {
  await clear();
  forgetTable(ID);
  hubs.set(ID, hub = new Hub(ID, noBus, () => {}));
  match = newMatch(1);
  seq = 0;
});
const detail: Detail = { style: 'fast', speed: 140, length: 'full', line: '', shot: null, event: '', position: null, fielder: null };
/** Bowls these balls: runs off the bat, 'W' for a wicket or 'wd' for a wide. */
async function bowl(...balls: (number | 'W' | 'wd')[]) {
  for (const b of balls) {
    const o: Outcome = { runsBat: typeof b === 'number' ? b : 0, extra: b === 'wd' ? 'wide' : null, wicket: b === 'W' ? 'bowled' : null, review: null, detail };
    if (matchOver(match)) match = newMatch(match.run + 1);
    const next = play(match, o);
    match = next.match;
    const ball: SavedBall = { type: 'ball', seq: ++seq, at: new Date().toISOString(), commentary: '', headline: '', style: 'punch', intro: null, wrap: matchOver(match) ? {} as SavedBall['wrap'] : null, summary: null, ...next.ball };
    await saveBall(pool, ID, ball);
    hub.newest = ball;
  }
}
const predict = (who: string | null, innings: number, over: number, bucket: string, id = ID) =>
  app.inject({ method: 'POST', url: `/api/matches/${id}/predictions`, payload: { innings, over, bucket }, headers: who ? { authorization: `Bearer ${tokens[who]}` } : {} });
const get = async (path: string, who?: string) => (await app.inject({ url: `/api/matches/${ID}/${path}`, headers: who ? { authorization: `Bearer ${tokens[who]}` } : {} })).json();
const mine = async (who: string) => (await get('predictions', who)).predictions as Pick[];

test('the buckets, and 10 points for the right one, 3 for the next one', () => {
  assert.deepEqual([0, 5, 6, 10, 11, 36].map(bucketOf), ['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  assert.deepEqual([3, 8, 15].map((runs) => pointsFor('0-5', runs)), [10, 3, 0]);
  assert.deepEqual([3, 8, 15].map((runs) => pointsFor('6-10', runs)), [3, 10, 3]);
  assert.deepEqual([3, 8, 15].map((runs) => pointsFor('11+', runs)), [0, 3, 10]);
});

test('the next over is always one that has not started, and the end of every over is seen once', () => {
  for (let run = 1; run <= 40; run++) {
    const balls: (Ball & { wrap: object | null })[] = [];
    for (let m = newMatch(run); !matchOver(m);) { const next = play(m, randomOutcome(m)); m = next.match; balls.push({ ...next.ball, wrap: matchOver(m) ? {} : null }); }
    balls.forEach((b, i) => {
      const next = nextOver(b), after = balls[i + 1], started = balls.slice(0, i + 1).some((x) => x.innings === next.innings && x.over === next.over && x.run === next.run);
      assert.equal(started, false);
      assert.equal(overEnds(b), !after || after.over !== b.over || after.innings !== b.innings);
      if (overEnds(b)) assert.deepEqual(next, after ? { run, innings: after.innings, over: after.over } : { run: run + 1, innings: 1, over: 1 });
    });
  }
});

test('contract: a fan predicts the next over once, before it starts', async () => {
  await bowl(1, 1);
  assert.equal((await predict(null, 1, 2, '6-10')).statusCode, 401);
  const made = await predict('asha', 1, 2, '6-10');
  assert.equal(made.statusCode, 201);
  assert.deepEqual(made.json(), { prediction: { run: 1, innings: 1, over: 2, bucket: '6-10', points: null, runs: null }, split: { '0-5': 0, '6-10': 1, '11+': 0 } });
  const again = await predict('asha', 1, 2, '11+');
  assert.equal(again.statusCode, 409);
  assert.match(again.json().error, /already predicted/);
  assert.equal((await mine('asha'))[0]!.bucket, '6-10');
  assert.match((await predict('asha', 1, 1, '0-5')).json().error, /locked/);
  assert.match((await predict('asha', 1, 3, '0-5')).json().error, /Only the next over/);
  for (const [innings, over, bucket] of [[1, 2, '5-6'], [3, 2, '0-5'], [1, 21, '0-5'], [1, 0, '0-5'], [1, 1.5, '0-5']] as const) assert.equal((await predict('ravi', innings, over, bucket)).statusCode, 400);
  assert.equal((await predict('ravi', 1, 2, '0-5', 'nope')).statusCode, 404);
});

test('ten taps at once make one prediction', async () => {
  await bowl(1);
  const codes = (await Promise.all(Array.from({ length: 10 }, () => predict('asha', 1, 2, '0-5')))).map((r) => r.statusCode).sort();
  assert.deepEqual(codes, [201, ...Array(9).fill(409)]);
});

test('the over locks with its first ball, even if this server has not heard of it yet', async () => {
  await bowl(0, 0, 0, 0, 0, 0);
  assert.equal((await predict('asha', 1, 2, '0-5')).statusCode, 201);   // over 1 has ended, over 2 has not started
  const before = hub.newest;
  await bowl('wd');                                                     // a wide starts the over too
  assert.equal((await predict('ravi', 1, 2, '0-5')).statusCode, 409);
  hub.newest = before;
  const late = await predict('meera', 1, 2, '0-5');
  assert.equal(late.statusCode, 409);
  assert.match(late.json().error, /locked/);
});

test('overs are scored when they end, extras count, and the leaderboard follows', async () => {
  await bowl(0);
  await predict('asha', 1, 2, '6-10');
  await predict('ravi', 1, 2, '0-5');
  await predict('meera', 1, 2, '11+');
  await bowl(0, 0, 0, 0, 0, /* over 2 */ 'wd', 4, 0, 0, 0, 0);
  assert.equal(await scorePredictions(ID, 1), 0);   // one ball to go
  assert.deepEqual(await get('leaderboard'), { run: 0, players: 0, leaderboard: [] });
  await bowl(1);                                     // 6 runs with the wide
  assert.equal(await scorePredictions(ID, 1), 3);
  assert.equal(await scorePredictions(ID, 1), 0);   // never twice
  assert.deepEqual((await mine('asha'))[0], { run: 1, innings: 1, over: 2, bucket: '6-10', points: 10, runs: 6 });

  await predict('ravi', 1, 3, '0-5');
  await bowl(0, 0, 0, 0, 0, 0);
  await scorePredictions(ID, 1);
  const board = await get('leaderboard', 'meera');
  assert.deepEqual(board.leaderboard.map((s: Standing) => [s.rank, s.name, s.points]), [[1, 'ravi', 13], [2, 'asha', 10], [3, 'meera', 3]]);
  assert.equal(board.players, 3);
  assert.deepEqual([board.me.rank, board.me.points, board.me.next], [3, 3, { name: 'asha', points: 10 }]);
  assert.equal((await get('leaderboard', 'ravi')).me.next, null);
  assert.ok(!JSON.stringify(board).includes('@'));   // no emails
});

test('an over cut short by the last wicket is scored, one that is never bowled is not', async () => {
  await bowl('W', 'W', 'W', 'W', 'W', 'W', 'W');
  assert.equal((await predict('asha', 1, 3, '0-5')).statusCode, 201);
  await bowl('W', 'W', 'W');                                            // all out in over 2
  await scorePredictions(ID, 1);
  assert.deepEqual((await mine('asha'))[0], { run: 1, innings: 1, over: 3, bucket: '0-5', points: null, runs: null });
  assert.equal((await predict('asha', 2, 1, '11+')).statusCode, 201);   // the next innings is open at once
  await bowl(6);                                                        // the target is passed with the first ball
  await scorePredictions(ID, 1);
  assert.equal((await mine('asha'))[0]!.points, 3);
});

test('a new match starts a new table, and the last one stays until its first over is scored', async () => {
  await bowl(...Array(10).fill('W'));
  await predict('asha', 2, 1, '6-10');
  await bowl(6);
  assert.equal((await predict('ravi', 1, 1, '0-5')).statusCode, 201);   // over 1 of the next match
  await scorePredictions(ID, 1);
  await bowl(0);
  assert.deepEqual([(await get('leaderboard')).run, (await get('leaderboard')).leaderboard[0].name], [1, 'asha']);
  await bowl(0, 0, 0, 0, 0);
  await scorePredictions(ID, 2);
  const now = await get('leaderboard', 'asha');
  assert.deepEqual([now.run, now.players, now.leaderboard[0].name, now.leaderboard[0].points, now.me], [2, 1, 'ravi', 10, null]);
});
