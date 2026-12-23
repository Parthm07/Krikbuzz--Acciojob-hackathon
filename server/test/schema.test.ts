import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { PoolClient } from 'pg';
import { pool } from '../src/db.ts';
import { migrate } from '../src/migrate.ts';

before(async () => { await migrate(); });
after(() => pool.end());

/** Runs against the real schema, then undoes everything. */
async function rollback(fn: (c: PoolClient) => Promise<void>) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query("INSERT INTO matches (id, name, team_a, team_b) VALUES ('t', 't', 'A', 'B')");
    await fn(c);
  } finally {
    await c.query('ROLLBACK');
    c.release();
  }
}
const UNIQUE = { code: '23505' };
const CHECK = { code: '23514' };
const addUser = async (c: PoolClient, email: string) =>
  (await c.query<{ id: string }>("INSERT INTO users (email, name, password_hash) VALUES ($1, 'n', 'h') RETURNING id", [email])).rows[0]!.id;
const addBall = (c: PoolClient, seq: number, extra: string | null = null) =>
  c.query<{ is_legal: boolean }>(
    `INSERT INTO balls (match_id, seq, run, innings, over, ball, batting_team, bowling_team, striker, non_striker, bowler, runs_bat, extras, extra_type, total_runs, total_wickets, detail, commentary)
     VALUES ('t', $1, 1, 1, 1, 1, 'A', 'B', 's', 'n', 'b', 0, $2, $3, 0, 0, '{}', '') RETURNING is_legal`, [seq, extra ? 1 : 0, extra]);

test('migrating twice changes nothing', async () => assert.deepEqual(await migrate(), []));

test('the demo match exists', async () => {
  assert.equal((await pool.query("SELECT 1 FROM matches WHERE id = 'demo'")).rowCount, 1);
});

test('a seq cannot be used twice in a match', () => rollback(async (c) => {
  await addBall(c, 1);
  await assert.rejects(addBall(c, 1), UNIQUE);
}));

test('wides and no-balls are not legal balls', () => rollback(async (c) => {
  assert.equal((await addBall(c, 1)).rows[0]!.is_legal, true);
  assert.equal((await addBall(c, 2, 'wide')).rows[0]!.is_legal, false);
  assert.equal((await addBall(c, 3, 'no_ball')).rows[0]!.is_legal, false);
}));

test('a fan gets one prediction per over', () => rollback(async (c) => {
  const id = await addUser(c, 'one@example.com');
  const predict = (run: number) => c.query("INSERT INTO predictions (user_id, match_id, run, innings, over, bucket) VALUES ($1, 't', $2, 1, 1, '0-5')", [id, run]);
  await predict(1);
  await predict(2); // same over in the next loop of the match is allowed
  await assert.rejects(predict(1), UNIQUE);
}));

test('email is unique whatever the letter case', () => rollback(async (c) => {
  await addUser(c, 'Fan@example.com');
  await assert.rejects(addUser(c, 'fan@EXAMPLE.com'), UNIQUE);
}));

test('an account needs a password or Google', () => rollback(async (c) => {
  await assert.rejects(c.query("INSERT INTO users (email, name) VALUES ('x@example.com', 'x')"), CHECK);
}));
