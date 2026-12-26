import { inningsOver, type Ball, type Match } from '../scorer.ts';

/**
 * One true fact after a line, such as "Rao has 34 off 22 now." Code counts it from the balls and AI has no part in it, so it cannot be wrong.
 * big: always worth saying. The others come at most every second ball, or every line would end with a sum.
 */
export interface Fact { kind: string; big: boolean; text: string }

const surname = (name: string) => name.split(' ').at(-1)!;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const overs = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;
const runs = (balls: Ball[]) => balls.reduce((n, b) => n + b.runsBat + b.extras, 0);
/** The mark that this ball took a number past: crossed(48, 52, [50, 100]) is 50. */
const crossed = (from: number, to: number, marks: number[]) => marks.find((m) => from < m && to >= m);

/** What could be said after this ball, most important first. `earlier` holds the balls before it. */
export function factsOf(ball: Ball, after: Match, earlier: Ball[]): Fact[] {
  const now = after.innings.at(-1)!, team = ball.battingTeam.split(' ')[0]!, name = surname(ball.striker), bowler = surname(ball.bowler);
  const all = [...earlier.filter((b) => b.run === ball.run && b.innings === ball.innings), ball];
  const batter = now.batters.find((b) => b.name === ball.striker)!, bowling = now.bowlers.find((b) => b.name === ball.bowler)!;
  const got = ball.runsBat + ball.extras, need = after.innings[0]!.runs + 1 - now.runs, left = 120 - now.legalBalls;
  const chasing = ball.innings === 2, over = all.filter((b) => b.over === ball.over), overEnds = ball.ball === 6 && !ball.extra;
  const stand = all.slice(all.slice(0, -1).findLastIndex((b) => b.wicket) + 1), standRuns = runs(stand), standBalls = stand.filter((b) => !b.extra).length;
  const sinceBoundary = all.length - 1 - all.findLastIndex((b) => b.runsBat >= 4);
  const found: Fact[] = [];
  const say = (when: unknown, kind: string, big: boolean, ...ways: string[]) => { if (when) found.push({ kind, big, text: ways[(ball.over * 5 + ball.ball + now.runs) % ways.length]! }); };

  if (inningsOver(after)) {   // the wrap tells how a match ended
    say(!chasing, 'target', true, `${now.bowlingTeam.split(' ')[0]} need ${now.runs + 1} to win.`);
    return found;
  }
  const mark = crossed(batter.runs - ball.runsBat, batter.runs, [50, 100]);
  say(mark, 'milestone', true, `${name} gets to ${mark} in ${plural(batter.balls, 'ball')}.`, `It took ${name} ${plural(batter.balls, 'ball')} to reach ${mark}.`);
  say(ball.wicket && ball.wicket !== 'run out' && bowling.wickets >= 2, 'wickets', true, `That is wicket number ${bowling.wickets} for ${bowler}.`, `${bowler} now has ${bowling.wickets} wickets for ${bowling.runs}.`);
  say(ball.wicket && standRuns >= 25, 'stand', true, `It ends a stand of ${standRuns}.`);
  say(ball.wicket, 'score', true, `${team} are ${now.runs}/${now.wickets}.`);
  const hundred = crossed(now.runs - got, now.runs, [50, 100, 150, 200]);
  say(hundred, 'team', true, `That brings up ${hundred} for ${team}, in ${overs(now.legalBalls)} overs.`);
  const together = crossed(standRuns - got, standRuns, [50, 100]);
  say(!ball.wicket && together, 'stand', true, `${name} and ${surname(ball.nonStriker)} have now put on ${standRuns} together.`);
  say(chasing && (ball.over === 20 || overEnds && ball.over >= 6 || ball.over >= 18 && ball.runsBat >= 4), 'need', true, `${team} need ${need} from ${plural(left, 'ball')}.`);

  say(ball.wicket === null && !ball.extra && all.length > 1 && batter.runs === ball.runsBat && ball.runsBat, 'mark', false, `${name} is off the mark.`);
  say(overEnds, 'over', false, `That is ${plural(runs(over), 'run')} from the over.`, `${team} are ${now.runs}/${now.wickets} after ${plural(ball.over, 'over')}.`);
  say(ball.runsBat && batter.runs >= 12, 'batter', false, `${name} has ${batter.runs} off ${batter.balls} now.`, `That takes ${name} to ${batter.runs} off ${batter.balls}.`);
  say(!ball.extra && !ball.runsBat && batter.balls >= 8 && batter.runs < batter.balls, 'slow', false, `${name} has only ${batter.runs} off ${batter.balls}.`);
  say(chasing && (ball.over >= 12 || need <= 60), 'need', false, `${team} need ${need} from ${plural(left, 'ball')}.`, `${need} needed now, with ${plural(left, 'ball')} left.`);
  say(!ball.extra && ball.ball < 6 && runs(over) >= 10, 'over', false, `That is ${runs(over)} from the over already.`);
  say(!ball.runsBat && !ball.extra && bowling.balls >= 9 && bowling.runs <= bowling.balls, 'bowler', false, `${bowler} has given away only ${bowling.runs} in ${overs(bowling.balls)} overs.`);
  say(!ball.extra && ball.runsBat < 4 && all.length > 12 && sinceBoundary >= 12, 'drought', false, `No boundary in the last ${sinceBoundary} balls.`);
  say(ball.extra && now.extras >= 4, 'extras', false, `That is ${now.extras} extras in the innings.`);
  say(!ball.wicket && standRuns >= 20 && standBalls > 5, 'stand', false, `These two have added ${standRuns} off ${standBalls} balls.`, `The stand is worth ${standRuns} now.`);
  say(!chasing && now.legalBalls >= 12 && !ball.extra, 'rate', false, `${team} are going at ${(now.runs / now.legalBalls * 6).toFixed(1)} an over.`);
  return found;
}

/** True if the line already tells this fact, or gives one of its numbers. */
function told(line: string, { kind, text }: Fact): boolean {
  const already: Record<string, RegExp> = { milestone: /\b(balls|off \d)/i, need: /\bneeds?\b.*\d/i, target: /\bneeds?\b.*\d/i, mark: /off the mark/i, stand: /\b(partnership|stand)\b/i, drought: /\bboundary\b/i };
  return Boolean(already[kind]?.test(line)) || (text.match(/\d+/g) ?? []).some((n) => Number(n) > 6 && new RegExp(`\\b${n}\\b`).test(line) && kind !== 'milestone');
}

/** The line with the best fact that is not in it yet. `recent` holds the kind of fact of each ball before ('' for none), and this ball's is added. */
export function withFact(line: string, facts: Fact[], recent: string[]): string {
  const fact = facts.find((f) => !told(line, f) && (f.big || (!recent.at(-1) && !recent.slice(-5).includes(f.kind))));
  recent.push(fact?.kind ?? '');
  if (recent.length > 5) recent.shift();
  return fact ? `${line}${/[.!?]$/.test(line) ? '' : '.'} ${fact.text}` : line;
}
