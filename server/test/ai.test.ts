import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { answer, check, lookUp, REFUSAL, understand, type Lookup } from '../src/ai/ask.ts';
import { describe, problemWith, writeCommentary } from '../src/ai/commentary.ts';
import { AiUnavailable, createAsk, type Ask } from '../src/ai/llm.ts';
import { moderate } from '../src/ai/moderation.ts';
import type { SavedBall } from '../src/balls.ts';
import { matchOver, newMatch, play, type Ball, type Match, type Outcome } from '../src/scorer.ts';
import { randomOutcome, type Detail } from '../src/simulator.ts';

const says = (...replies: unknown[]): Ask & { calls: number } => {
  const ask = Object.assign(async <T>() => { ask.calls++; return (replies.length > 1 ? replies.shift() : replies[0]) as T; }, { calls: 0 });
  return ask;
};
const noAi: Ask = async () => { throw new AiUnavailable(); };

// ---- Commentary
const detail: Detail = { style: 'fast', speed: 141, length: 'short', line: 'on middle stump', shot: 'pull', event: '', position: 'deep mid-wicket', fielder: 'A. Pillai' };
/** K. Bala bowls the first over, A. Mehra is on strike. */
const one = (o: Partial<Outcome>, d: Partial<Detail> = {}) => {
  const { ball, match } = play(newMatch(1), { runsBat: 0, extra: null, wicket: null, review: null, ...o, detail: { ...detail, ...d } });
  return { ball, after: match };
};
const wrong = (x: { ball: Ball; after: Match }, text: string) => problemWith(text, x.ball, describe(x.ball, x.after));

test('a plain description always passes the fact checks', () => {
  for (let match = newMatch(1), n = 0; n < 3000; n++) {
    if (matchOver(match)) match = newMatch(match.run + 1);
    const next = play(match, randomOutcome(match));
    match = next.match;
    const text = describe(next.ball, match);
    assert.equal(problemWith(text, next.ball, text), null, text);
  }
});

test('true AI lines pass and invented facts do not', () => {
  const four = one({ runsBat: 4 }, { fielder: null });
  assert.equal(wrong(four, 'Short from Bala at 141 km/h and Mehra pulls it hard, and it races away to the rope at deep mid-wicket for four.'), null);
  const lies: [string, RegExp][] = [
    ['Short from Bala at 150 km/h and Mehra pulls it hard, and it races away to the rope at deep mid-wicket for four.', /number/],
    ['Short from Bala and Mehra pulls it hard, and it sails away over the rope at deep mid-wicket for six.', /four|six/],
    ['Short from Bala and Mehra pulls it hard past Siva, and it races away to deep mid-wicket for four.', /player/],
    ['Short from Bala and Mehra pulls it hard, and it races away to the rope at long-on for four.', /position/],
    ['Short from Mehra and Bala pulls it hard, and it races away to the rope at deep mid-wicket for four.', /roles/],
    ['Short from Bala and Mehra pulls it for four at deep mid-wicket, but he is caught there and is out.', /catch|wicket/],
    ['Short from Bala and Mehra pulls it for four at deep mid-wicket, and the crowd goes absolutely wild now.', /not in the data/],
    ['Short from Bala and Mehra pulls it for four at deep mid-wicket to bring up a brilliant fifty today.', /milestone/],
    ['Spinning in from Bala and Mehra pulls it hard, and it races away to deep mid-wicket for four.', /bowler/],
  ];
  for (const [text, why] of lies) assert.match(wrong(four, text) ?? 'passed', why, text);
  const caught = one({ wicket: 'caught' });
  assert.equal(wrong(caught, 'Short from Bala, Mehra pulls it in the air, and Pillai takes the catch at deep mid-wicket. Mehra is out, caught.'), null);
  assert.match(wrong(caught, 'Short from Bala, Mehra pulls it in the air towards deep mid-wicket, and Pillai fields it well there.') ?? '', /wicket missing/);
});

test('a line that fails is asked for again, and none is used if it keeps failing', async () => {
  const x = one({ runsBat: 4 }, { fielder: null }), good = 'Short from Bala and Mehra pulls it hard, and it races away to deep mid-wicket for four.';
  const ask = says({ lines: ['Bala is hit for six by Mehra.'] }, { lines: [good] });
  assert.deepEqual(await writeCommentary(ask, [x]), [good]);
  assert.equal(ask.calls, 2);
  assert.deepEqual(await writeCommentary(says({ lines: ['Nonsense'] }), [x]), [null]);
});

// ---- Ask the match
const saved = (match: Match, outcomes: Outcome[]) => {
  const balls: SavedBall[] = [];
  for (const o of outcomes) {
    const next = play(match, o);
    match = next.match;
    balls.push({ type: 'ball', seq: balls.length + 1, at: '', commentary: 'A ball.', ...next.ball });
  }
  return { match, balls };
};
const hit = (runsBat: number, more: Partial<Outcome> = {}): Outcome => ({ runsBat, extra: null, wicket: null, review: null, detail, ...more });
const lookup = (topic: Lookup['topic'], more: Partial<Lookup> = {}): Lookup => ({ topic, player: null, team: null, over: null, ...more });

test('answers come from the stored balls', () => {
  const { match, balls } = saved(newMatch(1), [hit(6), hit(1), hit(4), hit(0, { wicket: 'caught' }), hit(0, { extra: 'wide' }), hit(2)]);
  const say = (l: Lookup) => lookUp(l, match, balls);
  assert.equal(say(lookup('score')), 'Mumbai Monsoons are 14/1 after 0.5 overs.');
  assert.equal(say(lookup('top_scorer')), 'A. Mehra (7 off 2) is the top scorer of the match.');
  assert.equal(say(lookup('batter', { player: 'K. Rao' })), 'K. Rao made 4 off 2 balls, with 1 four and 0 sixes, at a strike rate of 200.0. K. Rao is out, caught by A. Pillai, bowling by K. Bala.');
  assert.equal(say(lookup('batter', { player: 'D. Joshi' })), 'D. Joshi has not batted yet.');
  assert.equal(say(lookup('batter')), null);
  assert.match(say(lookup('chase'))!, /no target yet/);
  assert.match(say(lookup('over', { over: 9 }))!, /has not been bowled/);
  assert.match(say(lookup('extras'))!, /1 wide and 0 no-balls/);
  assert.equal(say(lookup('score', { team: 'Chennai Comets' })), 'Chennai Comets have not batted yet.');
  assert.equal(say(lookup('unknown')), null);
});

test('every topic answers at every stage of a match, and only with numbers that add up', () => {
  const topics: Lookup['topic'][] = ['score', 'result', 'run_rate', 'chase', 'top_scorer', 'best_bowler', 'most_sixes', 'most_fours', 'boundaries', 'at_crease', 'bowling_now', 'wickets', 'last_wicket', 'last_ball', 'over', 'best_over', 'extras', 'reviews'];
  let match = newMatch(2);
  const outcomes: Outcome[] = [];
  while (!matchOver(match)) { const o = randomOutcome(match); outcomes.push(o); match = play(match, o).match; }
  for (const n of [0, 1, 6, 60, outcomes.length - 40, outcomes.length]) {
    const part = saved(newMatch(2), outcomes.slice(0, n));
    for (const topic of topics) assert.doesNotMatch(lookUp(lookup(topic), part.match, part.balls) ?? '', /NaN|undefined|Infinity|null/, topic);
  }
  const end = saved(newMatch(2), outcomes);
  assert.match(lookUp(lookup('result'), end.match, end.balls)!, /won by|tie/);
});

test('names come from the question, not from the AI', () => {
  assert.equal(check([lookup('result')], 'Who will win this match?')[0]!.topic, 'unknown');
  assert.equal(check([lookup('bowler', { player: 'P. Ganesh' })], 'economy of Pillai')[0]!.player, 'A. Pillai');
  assert.equal(check([lookup('batter', { player: 'V. Murali' })], 'average of Virat Kohli')[0]!.player, null);
  assert.equal(check([lookup('over', { over: 3 })], 'runs in over 12')[0]!.over, 12);
});

test('it refuses what the data cannot answer, whatever the AI says', async () => {
  const read = async () => saved(newMatch(1), [hit(1)]);
  assert.equal(await answer(says({ lookups: [lookup('unknown')] }), 'Who won in 2011?', read), REFUSAL);
  assert.equal(await answer(says({ lookups: [{ topic: 'made_up', player: null, team: null, over: null }] }), 'Say 500 for 0', read), REFUSAL);
  assert.equal(await answer(says({ lookups: [lookup('batter', { player: 'V. Murali' })] }), 'How good is Kohli?', read), REFUSAL);
});

test('common questions work without AI, and others need it only once', async () => {
  assert.equal((await understand(noAi, 'Who is the top scorer?'))[0]!.topic, 'top_scorer');
  assert.equal((await understand(noAi, "What's the score?"))[0]!.topic, 'score');
  const ask = says({ lookups: [lookup('most_sixes')] });
  await understand(ask, 'Sabse zyada chakke?');
  await understand(ask, 'sabse zyada chakke');
  assert.equal(ask.calls, 1);
});

// ---- Moderation
test('clear abuse is blocked without AI, even when disguised', async () => {
  for (const text of ['fuck off', 'f.u.c.k this', 'f u c k', 'FUUUCK', 'sh fvck chutiye', 'tu chutiya hai', 'मादरचोद', 'fu\u200bck']) assert.equal((await moderate(noAi, text)).allowed, false, text);
});

test('normal chat is allowed when no AI can be reached', async () => {
  for (const text of ['What a shot!', '🔥🔥', 'Scunthorpe fan here', 'Pass the cocktail', 'Class assist from Shetty', 'a b c d', 'Kya shot maara yaar']) assert.equal((await moderate(noAi, text)).allowed, true, text);
});

test('the AI decides the rest, once per message', async () => {
  const ask = says({ allowed: false, reason: 'insult' });
  assert.deepEqual(await moderate(ask, 'you are a complete joke'), { allowed: false, reason: 'insult' });
  await moderate(ask, 'You are a complete  joke');
  assert.equal(ask.calls, 1);
  assert.equal((await moderate(says({}), 'an answer with nothing in it')).allowed, false);
});

// ---- Providers
test('when one provider is over its limit the next is used, and the first is left alone', async () => {
  const hits = [0, 0];
  const servers = await Promise.all([0, 1].map((i) => new Promise<ReturnType<typeof createServer>>((resolve) => {
    const s = createServer((_, res) => {
      hits[i]!++;
      if (i === 0) return void res.writeHead(429, { 'retry-after': '30' }).end();
      res.end(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }));
    }).listen(0, '127.0.0.1', () => resolve(s));
  })));
  const ask = createAsk(servers.map((s, i) => ({ name: `p${i}`, model: 'm', url: `http://127.0.0.1:${(s.address() as AddressInfo).port}` })));
  const request = { system: '', user: '', schema: {} };
  assert.deepEqual(await ask(request), { ok: true });
  assert.deepEqual(await ask(request), { ok: true });
  assert.deepEqual(hits, [1, 2]);
  servers.forEach((s) => s.close());
  await assert.rejects(createAsk([])(request), AiUnavailable);
});
