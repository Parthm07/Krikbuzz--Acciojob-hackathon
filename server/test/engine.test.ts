import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { brief } from '../src/ai/commentary.ts';
import { liveCommentary, weight } from '../src/ai/live.ts';
import { AiUnavailable, type Ask, type Request } from '../src/ai/llm.ts';
import { type SavedBall } from '../src/balls.ts';
import { pool } from '../src/db.ts';
import { startEngine, type Planned } from '../src/engine.ts';
import { keepLines, savedLibrary, type Library, type LibraryBall } from '../src/library.ts';
import { migrate } from '../src/migrate.ts';
import { matchOver, newMatch, play } from '../src/scorer.ts';
import { randomOutcome } from '../src/simulator.ts';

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

/** Two made-up matches. */
const matches = [1, 2].map((id) => {
  const balls: LibraryBall[] = [];
  for (let match = newMatch(id); !matchOver(match);) {
    const outcome = randomOutcome(match);
    match = play(match, outcome).match;
    balls.push({ ...outcome, commentary: `Line ${id}-${balls.length}` });
  }
  return balls;
});
const lineOf = (b: { commentary: string | null }) => /^Line \d+-\d+/.exec(b.commentary ?? '')?.[0];
const inTurn = (list: LibraryBall[][]): Library => async (_, run) => [...list[(run - 1) % 2]!];
const library = inTurn(matches);
const none: Library = async () => [];
const run = (ballMs: number, options: { library?: Library; keepRuns?: number; onUpcoming?: (balls: Planned[]) => unknown } = { library: none }) => {
  const balls: SavedBall[] = [], errors: unknown[] = [];
  const engine = startEngine({ matchId: ID, ballMs, ...options, onBall: (b) => balls.push(b), onError: (e) => errors.push(e) });
  return { balls, errors, stop: engine.stop, bowlNow: engine.bowlNow };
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

test('an admin can have balls bowled right away, and then play goes on as usual', async () => {
  const a = run(60_000);
  assert.equal(a.bowlNow(1), false);   // this server is not bowling yet
  await until(() => a.balls.length === 1);
  assert.equal(a.bowlNow(3), true);
  await until(() => a.balls.length === 4, 5000);
  await sleep(500);
  assert.equal(a.balls.length, 4);
  a.bowlNow(1);
  await until(() => a.balls.length === 5, 5000);
  await a.stop();
  checkSequence(await saved());
});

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

test('it plays the library in turn, as new matches, and drops older balls', async () => {
  const a = run(0, { library, keepRuns: 2 });
  await until(() => (a.balls.at(-1)?.run ?? 0) >= 4);
  await a.stop();
  const lines = (n: number) => a.balls.filter((b) => b.run === n).map(lineOf);
  assert.deepEqual(lines(1), matches[0]!.map((b) => b.commentary));
  assert.deepEqual(lines(2), matches[1]!.map((b) => b.commentary));
  assert.deepEqual(lines(3), lines(1));
  const rows = await saved();
  assert.equal(rows[0]!.run, 2);
  assert.ok(rows[0]!.seq > 1);
  checkSequence(rows);
});

test('a restart finishes the same library match, unless the library has changed', async () => {
  const a = run(1, { library });
  await until(() => a.balls.length >= 40);
  await a.stop();
  const b = run(1, { library });
  await until(() => b.balls.length >= 10);
  await b.stop();
  const all = [...a.balls, ...b.balls];
  assert.deepEqual(all.map(lineOf), matches[0]!.slice(0, all.length).map((x) => x.commentary));
  const c = run(1, { library: inTurn([matches[1]!, matches[0]!]) });
  await until(() => c.balls.length >= 10);
  await c.stop();
  assert.ok(c.balls.every((x) => !x.commentary.startsWith('Line ')));   // described from its own data instead
  checkSequence(await saved());
});

/** Gives back the true description of each ball with a word added, which passes the fact checks. */
const fakeAi = () => {
  const ask = Object.assign(async <T>({ user }: Request) => {
    ask.calls++;
    if (/player of the match/.test(user)) return { text: `${user} Enjoy the wrap.` } as T;
    if (/^Highlights:$/m.test(user)) return { text: `${user.split('\nHighlights')[0]} What an innings that was, from the first ball of it to the end.`, first: '', second: '', third: '' } as T;
    if (!/^1\. \[/.test(user)) return { text: `${user} Enjoy the match.` } as T;   // the opening
    return { balls: user.split('\n').map((line) => {
      const [, style, truth] = /^\d+\. \[(\w+), [^\]]+\] (.*)$/.exec(line)!;
      const now = `Now ${brief(truth!).replace(/ fields /g, ' has it ')}`;   // a list of facts would be refused as a report
      return { headline: `Ball ${ask.calls}`, text: style === 'voices' ? `A: ${now} B: Yes.` : now };
    }) } as T;
  }, { calls: 0 });
  return ask;
};

test('AI writes fresh lines for at least 70% of balls, those that matter most first, also across the end of a match', async () => {
  const errors: unknown[] = [], ai = fakeAi(), written: Planned[] = [];
  const a = run(1, { library, onUpcoming: liveCommentary(ai, () => true, (e) => errors.push(e), (lines) => written.push(...lines)) });
  await until(() => (a.balls.at(-1)?.run ?? 0) >= 2 && a.balls.at(-1)!.over >= 2);
  await a.stop();
  assert.deepEqual([...errors, ...a.errors], []);
  const later = a.balls.slice(60), fresh = later.filter((b) => /^(A: )?Now /.test(b.commentary)), share = fresh.length / later.length;
  assert.ok(share > 0.7 && share < 0.9, `AI wrote ${share}`);
  const big = later.filter((b) => b.wicket || b.runsBat >= 4 || b.review);
  assert.ok(big.filter((b) => fresh.includes(b)).length > big.length * 0.9);
  assert.ok(written.length && written.every((b) => b.index === null || matches[(b.ball.run - 1) % 2]![b.index]!.detail === b.ball.detail));   // each knows its place in the library
  // Only the first ball of a match has an intro. The first match started too soon for the AI, so it has the plain one.
  const intros = (await pool.query<{ innings: number; over: number; ball: number; text: string }>("SELECT innings, over, ball, intro->>'text' AS text FROM balls WHERE match_id = $1 AND intro IS NOT NULL ORDER BY seq", [ID])).rows;
  assert.equal(intros.length, a.balls.at(-1)!.run);
  assert.ok(intros.every((x) => x.innings === 1 && x.over === 1 && x.ball === 1 && x.text.startsWith('Welcome to ')));
  assert.ok(!intros[0]!.text.endsWith('Enjoy the match.') && intros[1]!.text.endsWith('Enjoy the match.'));
  // Every finished match has a wrap on its last ball.
  const ends = a.balls.filter((b, i) => a.balls[i + 1] && a.balls[i + 1]!.run !== b.run);
  assert.ok(ends.length && ends.every((b) => b.wrap?.text.endsWith('Enjoy the wrap.')));
  assert.equal(a.balls.filter((b) => b.wrap).length, ends.length);
  // Every innings that ended has a summary with three highlights on its last ball, and nowhere else.
  const closed = a.balls.filter((b, i) => a.balls[i + 1] && a.balls[i + 1]!.innings !== b.innings || ends.includes(b));
  assert.deepEqual(a.balls.filter((b) => b.summary).map((b) => b.seq), closed.map((b) => b.seq));
  assert.ok(closed.every((b) => b.summary!.innings === b.innings && b.summary!.highlights.length === 3 && b.summary!.text.includes(`${b.totalRuns}/${b.totalWickets}`) && b.summary!.text.includes('What an innings')));
  assert.ok(ai.calls <= 2 * Math.ceil(a.balls.length / 50) + 4 * a.balls.at(-1)!.run, `${ai.calls} requests for ${a.balls.length} balls`);   // two for every 50 balls, and an opening, two summaries and a wrap for each match
  checkSequence(await saved());
});

test('the match never waits for AI: slow, failing or not needed, it uses the saved lines', async () => {
  const errors: unknown[] = [], ai = fakeAi();
  const never: Ask = () => new Promise(() => {}), down: Ask = async () => { throw new AiUnavailable(); };
  const cases: [Ask, boolean][] = [[never, true], [down, true], [ai, false]];
  for (const [ask, watched] of cases) {
    await clear();
    const a = run(1, { library, onUpcoming: liveCommentary(ask, () => watched, (e) => errors.push(e)) });
    await until(() => a.balls.length >= 60);
    await a.stop();
    assert.deepEqual(a.balls.map(lineOf), matches[0]!.slice(0, a.balls.length).map((b) => b.commentary));
  }
  assert.equal(errors.length, 1);   // it failed once, then paused instead of asking after every ball
  assert.equal(ai.calls, 0);        // nobody watching, nothing asked
});

test('of two equal balls, the one whose saved line can still get better is written', () => {
  const { ball } = play(newMatch(1), { ...matches[0]![0]!, runsBat: 0, extra: null, wicket: null, review: null });
  const story = { mood: 'building', facts: '', meaning: '', words: '' } as const;
  assert.ok(weight({ ball, story, improved: false }) > weight({ ball, story, improved: true }));
  assert.ok(weight({ ball: { ...ball, runsBat: 6 }, story, improved: true }) > weight({ ball, story, improved: false }));
});

test('lines written live are saved in the library and used, with their style, when the match is played again', async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM library');
    for (const id of [1, 2]) await client.query('INSERT INTO library VALUES ($1, $2)', [id, JSON.stringify(matches[id - 1])]);
    // keepLines has a transaction of its own. Here it runs inside this one, which is undone below.
    const inside = { query: (sql: string, values?: unknown[]) => (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) ? null : client.query(sql, values)), release: () => {} };
    const db = { connect: async () => inside } as unknown as typeof pool;
    const line = (run: number, index: number | null, from: LibraryBall) => ({ index, ball: { ...play(newMatch(run), from).ball, run }, commentary: 'A: New line. B: Yes.', headline: 'New', style: 'voices' as const });
    await keepLines(db, [line(3, 0, matches[0]![0]!), line(2, 0, matches[0]![0]!), line(1, null, matches[0]![1]!)]);   // match 3 is library match 1 again
    const [first, second] = [await savedLibrary(client, 1), await savedLibrary(client, 2)];
    assert.deepEqual(first[0], { ...matches[0]![0]!, commentary: 'A: New line. B: Yes.', headline: 'New', style: 'voices' });
    assert.deepEqual(first.slice(1), matches[0]!.slice(1));
    assert.deepEqual(second, matches[1]);   // that line was about another ball, so it is not kept
    await clear();
    const a = run(1, { library: async () => [...first] });
    await until(() => a.balls.length >= 2);
    await a.stop();
    assert.deepEqual([a.balls[0]!.commentary.slice(0, 22), a.balls[0]!.headline, a.balls[0]!.style], ['A: New line. B: Yes.', 'New', 'voices']);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});

test('library matches come from the database in turn, and an odd one out is not used', async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');   // undone below, so a real library is never touched
    await client.query('DELETE FROM library');
    assert.deepEqual(await savedLibrary(client, 1), []);
    for (const id of [1, 2, 3]) await client.query('INSERT INTO library VALUES ($1, $2)', [id, JSON.stringify([{ commentary: `m${id}` }])]);
    const got = [];
    for (const n of [1, 2, 3, 4, 5]) got.push((await savedLibrary(client, n))[0]!.commentary);
    assert.deepEqual(got, ['m1', 'm2', 'm1', 'm2', 'm1']);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});
