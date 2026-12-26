import assert from 'node:assert/strict';
import { MATCHES, teamsOf } from '../src/teams.ts';
import { test } from 'node:test';
import { inningsOver, matchOver, newMatch, play, type Ball, type Match, type Outcome } from '../src/scorer.ts';
import { randomOutcome } from '../src/simulator.ts';

const detail = randomOutcome(newMatch(1)).detail;   // does not affect the score
const hit = (runsBat: number): Outcome => ({ runsBat, extra: null, wicket: null, review: null, detail });
const wide: Outcome = { ...hit(0), extra: 'wide' };
const noBall = (runsBat = 0): Outcome => ({ ...hit(runsBat), extra: 'no_ball' });
const out = (wicket = 'bowled'): Outcome => ({ ...hit(0), wicket });
const times = (n: number, o: Outcome) => Array<Outcome>(n).fill(o);

function playAll(outcomes: Outcome[], match: Match = newMatch(1)) {
  const balls: Ball[] = [];
  for (const o of outcomes) {
    const next = play(match, o);
    match = next.match;
    balls.push(next.ball);
  }
  return { match, balls, now: match.innings.at(-1)! };
}
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

test('wides and no-balls add a run but do not count towards the over', () => {
  const { now, balls } = playAll([hit(1), wide, noBall(4), ...times(5, hit(0)), hit(0)]);
  assert.equal(now.runs, 1 + 1 + 5);
  assert.equal(now.extras, 2);
  assert.equal(now.legalBalls, 7);
  assert.deepEqual(balls.map((b) => `${b.over}.${b.ball}`), ['1.1', '1.2', '1.2', '1.2', '1.3', '1.4', '1.5', '1.6', '2.1']);
});

test('the batter faces a no-ball but not a wide', () => {
  const { now } = playAll([wide, noBall(6)]);
  assert.deepEqual(now.batters[0], { name: 'A. Mehra', runs: 6, balls: 1, fours: 0, sixes: 1, out: null, how: null });
  assert.equal(now.wides, 1);
});

test('batters swap on odd runs and at the end of an over', () => {
  const facing = (outcomes: Outcome[]) => { const { now } = playAll(outcomes); return now.striker; };
  assert.equal(facing([hit(1)]), 1);
  assert.equal(facing([hit(2)]), 0);
  assert.equal(facing([hit(3)]), 1);
  assert.equal(facing([noBall(1)]), 1);
  assert.equal(facing(times(6, hit(0))), 1);
  assert.equal(facing([...times(5, hit(0)), hit(1)]), 0);   // a single off the last ball keeps the strike
});

test('a wicket brings in the next batter and credits the bowler, except for a run out', () => {
  const { now, balls } = playAll([hit(1), out('lbw'), out('run out')]);
  assert.equal(balls[1]!.playerOut, 'K. Rao');
  assert.equal(balls[2]!.striker, 'V. Desai');
  assert.equal(now.wickets, 2);
  assert.equal(now.bowlers[0]!.wickets, 1);
  assert.equal(now.batters[now.striker]!.name, 'S. Kulkarni');
});

test('the scorecard says how each batter got out and when', () => {
  const by = (wicket: string, fielder: string | null): Outcome => ({ ...out(wicket), detail: { ...detail, fielder } });
  const { now } = playAll([hit(4), by('bowled', null), by('caught', 'A. One'), wide, by('caught behind', 'B. Two'), by('run out', 'C. Three'), by('lbw', null)]);
  const bowler = now.bowlers[0]!.name;
  assert.deepEqual(now.falls.map((f) => now.batters.find((b) => b.name === f.name)!.how), [`b ${bowler}`, `c A. One b ${bowler}`, `c B. Two b ${bowler}`, 'run out (C. Three)', `lbw b ${bowler}`]);
  assert.deepEqual(now.falls.map((f) => `${f.runs} ${f.at}`), ['4 0.2', '4 0.3', '5 0.4', '5 0.5', '5 0.6']);
});

test('an innings ends after 20 overs', () => {
  assert.equal(inningsOver(playAll(times(119, hit(0))).match), false);
  assert.equal(inningsOver(playAll(times(120, hit(0))).match), true);
});

test('an innings ends after 10 wickets', () => {
  assert.equal(inningsOver(playAll(times(9, out())).match), false);
  assert.equal(inningsOver(playAll(times(10, out())).match), true);
});

test('the chase ends when the target is passed, not when the scores are level', () => {
  const first = playAll([hit(4), ...times(10, out())]).match;
  const level = playAll([hit(4)], first);
  assert.equal(level.balls[0]!.innings, 2);
  assert.equal(level.balls[0]!.battingTeam, 'Nanded Legends');
  assert.equal(matchOver(level.match), false);
  const won = playAll([wide], level.match).match;   // an extra can win it
  assert.equal(matchOver(won), true);
  assert.throws(() => play(won, hit(0)), /over/);
});

test('playing a ball never changes the match it was given', () => {
  const before = playAll([hit(1), wide]).match;
  const copy = structuredClone(before);
  play(before, out());
  assert.deepEqual(before, copy);
});

test('the teams take turns to bat first', () => {
  assert.equal(newMatch(1).innings[0]!.battingTeam, 'Jaipur Jets');
  assert.equal(newMatch(2).innings[0]!.battingTeam, 'Latur Heroes');
});

test('1,000 simulated matches always add up', () => {
  for (let run = 1; run <= 1000; run++) {
    let match = newMatch(run), last: Ball | undefined;
    while (!matchOver(match)) {
      const next = play(match, randomOutcome(match));
      if (last && last.over !== next.ball.over && last.innings === next.ball.innings) assert.notEqual(last.bowler, next.ball.bowler);
      assert.ok(next.ball.detail.fielder !== next.ball.bowler || next.ball.detail.position === 'bowler');
      if (next.ball.review) assert.equal(next.ball.review === 'out', next.ball.wicket !== null);
      match = next.match;
      last = next.ball;
    }
    assert.equal(match.innings.length, 2);
    for (const i of match.innings) {
      assert.equal(sum(i.batters.map((b) => b.runs)) + i.extras, i.runs);
      assert.equal(sum(i.bowlers.map((b) => b.runs)), i.runs);
      assert.equal(sum(i.bowlers.map((b) => b.balls)), i.legalBalls);
      assert.equal(i.batters.filter((b) => b.out).length, i.wickets);
      assert.deepEqual(i.falls.map((f) => f.name).sort(), i.batters.filter((b) => b.how).map((b) => b.name).sort());
      assert.ok(i.batters.every((b, n) => n < i.wickets + 2 || (!b.balls && !b.out)));   // the web page works out who has come in this way
      assert.ok(i.legalBalls <= 120 && i.wickets <= 10 && i.bowlers.every((b) => b.balls <= 24));
    }
  }
});

test('every stored match has two teams that no other match has', () => {
  const names = Array.from({ length: MATCHES }, (_, i) => teamsOf(i + 1).map((t) => t.name));
  assert.equal(MATCHES, 74);
  for (const part of [0, 1]) assert.equal(new Set(names.flat().map((name) => name.split(' ')[part])).size, 148);   // neither the city nor the nickname is used twice
  for (const [a, b] of names) assert.notEqual(a!.slice(0, 3), b!.slice(0, 3));   // the app shows the first three letters
  assert.deepEqual(teamsOf(MATCHES + 1), teamsOf(1));   // the names repeat together with the matches
});
