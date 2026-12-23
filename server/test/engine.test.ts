import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { type SavedBall } from '../src/balls.ts';
import { pool } from '../src/db.ts';
import { startEngine } from '../src/engine.ts';
import { migrate } from '../src/migrate.ts';

const ID = 'engine-test';
const clear = () => pool.query('DELETE FROM balls WHERE match_id = $1', [ID]);
before(async () => {
  await migrate();
  await pool.query("INSERT INTO matches (id, name, team_a, team_b) VALUES ($1, 't', 'A', 'B') ON CONFLICT DO NOTHING", [ID]);
});
beforeEach(clear);
after(async () => {
  await clear();
  await pool.query('DELETE FROM matches WHERE id = $1', [ID]);
  await pool.end();
});

const run = (ballMs: number, repeatAfter?: number) => {
  const balls: SavedBall[] = [], errors: unknown[] = [];
  const engine = startEngine({ matchId: ID, ballMs, repeatAfter, onBall: (b) => balls.push(b), onError: (e) => errors.push(e) });
  return { balls, errors, stop: engine.stop };
};
async function until(done: () => boolean | Promise<boolean>, ms = 20_000) {
  const end = Date.now() + ms;
  while (!(await done())) {
    if (Date.now() > end) throw new Error('Timed out');
    await sleep(10);
  }
}
interface Row { seq: number; run: number; innings: number; total_runs: number; extras: number; runs_bat: number; line: string }
const saved = async () => (await pool.query<Row>(
  `SELECT seq, run, innings, total_runs, extras, runs_bat, concat_ws('|', innings, over, ball, batting_team, striker, bowler, runs_bat, extra_type, wicket, review, total_runs, total_wickets) AS line
   FROM balls WHERE match_id = $1 ORDER BY seq`, [ID])).rows;
/** No gaps in seq, and every total is the one before plus this ball. */
function checkSequence(rows: Row[]) {
  rows.forEach((row, i) => {
    const prev = rows[i - 1];
    if (prev) assert.equal(row.seq, prev.seq + 1);
    const carried = prev && prev.run === row.run && prev.innings === row.innings ? prev.total_runs : 0;
    if (prev || row.seq === 1) assert.equal(row.total_runs, carried + row.runs_bat + row.extras);
  });
}

test('every announced ball is already saved, in order', async () => {
  const a = run(1);
  await until(() => a.balls.length >= 30);
  await a.stop();
  assert.deepEqual(a.errors, []);
  assert.deepEqual(a.balls.map((b) => b.seq), (await saved()).map((r) => r.seq));
});

test('a restart carries on with the same score and the next seq', async () => {
  const a = run(1);
  await until(() => a.balls.length >= 150);
  await a.stop();
  const b = run(1);
  await until(() => b.balls.length >= 30);
  await b.stop();
  assert.equal(b.balls[0]!.seq, a.balls.at(-1)!.seq + 1);
  checkSequence(await saved());
});

test('only one server bowls, and the other takes over', async () => {
  const a = run(5);
  await until(() => a.balls.length >= 5);
  const b = run(5);
  await sleep(700);
  assert.equal(b.balls.length, 0);
  await a.stop();
  await until(() => b.balls.length >= 10);
  await b.stop();
  checkSequence(await saved());
});

test('it recovers when the database drops the connection', async () => {
  const a = run(5);
  await until(() => a.balls.length >= 5);
  await pool.query("SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND classid = 727002 AND objid::bigint = (hashtext($1)::bigint & 4294967295)", [ID]);
  await until(() => a.errors.length > 0);
  const count = a.balls.length;
  await until(() => a.balls.length >= count + 10);
  await a.stop();
  checkSequence(await saved());
});

test('after enough matches it repeats them as new matches and drops older balls', async () => {
  const a = run(0, 2);
  await until(() => (a.balls.at(-1)?.run ?? 0) >= 2);
  const first = await saved().then((rows) => rows.filter((r) => r.run === 1).map((r) => r.line));   // kept until match 4 starts
  await until(() => (a.balls.at(-1)?.run ?? 0) >= 4);
  await a.stop();
  const rows = await saved();
  assert.deepEqual(rows.filter((r) => r.run === 3).map((r) => r.line), first);
  assert.equal(rows[0]!.run, 2);
  assert.ok(rows[0]!.seq > 1);
  checkSequence(rows);
});
