import { inningsOver, matchOver, type Ball, type Match } from '../scorer.ts';

/** The mood of the match, and how the AI should sound in it. Code picks the mood, so the AI never has to guess the state of the match. */
export const MOODS = {
  'last over': 'breathless, every single run is precious',
  tense: 'nervous and tight, it could go either way',
  desperate: 'time is running out, they must hit almost everything',
  cruising: 'relaxed and confident, they are walking home',
  pressure: 'squeezed and restless, the bowlers are on top',
  charge: 'fast and thrilling, the batters are on top',
  powerplay: 'bright and bold, batters taking chances early',
  death: 'loud and urgent, runs are wanted from every ball',
  building: 'patient and warm, both sides thinking about what comes next',
} as const;
export type Mood = keyof typeof MOODS;
/** facts are counted from the balls. meaning is what the ball does to the match. words are match words the AI may use for this ball because they are true, such as "another". */
export interface Story { mood: Mood; facts: string; meaning: string; words: string }

type Kind = 'dot' | 'run' | 'boundary' | 'wicket' | 'extra';
/** What a ball means in each mood. The same single is a relief, not enough, or all they need. */
const MEANING: Record<Mood, Record<Exclude<Kind, 'extra'>, string>> = {
  'last over': { dot: 'A dot ball this late is gold for the bowling side.', run: 'They will take any run they can get now.', boundary: 'What a time to hit it.', wicket: 'What a time to strike.' },
  tense: { dot: 'That is a point to the bowling side.', run: 'They keep the chase moving.', boundary: 'That swings the match towards the batting side.', wicket: 'That swings the match towards the bowling side.' },
  desperate: { dot: 'A dot ball really hurts now.', run: 'It helps, but they need much more than this.', boundary: 'That is what they need, and they need more of them.', wicket: 'The chase is slipping away.' },
  cruising: { dot: 'There is no hurry, they have time.', run: 'This is all they need to do from here.', boundary: 'They are in full control of this chase.', wicket: 'It hurts, but they are still well ahead.' },
  pressure: { dot: 'The batters are stuck.', run: 'It lets a little pressure off.', boundary: 'That breaks the squeeze.', wicket: 'The batting side is in trouble.' },
  charge: { dot: 'The bowler gets a rare quiet ball.', run: 'The runs keep flowing.', boundary: 'The bowler has no answer.', wicket: 'That stops the charge.' },
  powerplay: { dot: 'The bowler holds firm in the powerplay.', run: 'They keep busy in the powerplay.', boundary: 'Just what they want from the powerplay.', wicket: 'A big blow in the powerplay.' },
  death: { dot: 'A dot ball is worth a lot this late.', run: 'They want more than this so late in the innings.', boundary: 'Just what they want this late.', wicket: 'There is little time left to rebuild.' },
  building: { dot: 'The bowler will be happy with that.', run: 'They keep the score ticking.', boundary: 'That lifts the scoring.', wicket: 'Someone has to rebuild now.' },
};
const kindOf = (b: Ball): Kind => (b.wicket ? 'wicket' : b.runsBat >= 4 ? 'boundary' : b.extra ? 'extra' : b.runsBat ? 'run' : 'dot');

const boundary = (b: Ball) => b.runsBat >= 4;
const dot = (b: Ball) => !b.runsBat && !b.extras && !b.wicket;
const runs = (balls: Ball[]) => balls.reduce((n, b) => n + b.runsBat + b.extras, 0);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** How many balls at the end of the list are like this. */
const streak = (balls: Ball[], like: (b: Ball) => boolean) => balls.length - 1 - balls.findLastIndex((b) => !like(b));

/**
 * What this ball means for the match, as true sentences. The same single is routine in over 9 and gold in over 20.
 * `earlier` holds the balls before it. All of it is counted from them, so the AI can tell a story without making one up.
 */
export function tellStory(ball: Ball, after: Match, earlier: Ball[]): Story {
  const all = [...earlier.filter((b) => b.run === ball.run && b.innings === ball.innings), ball], before = all.slice(0, -1);
  const now = after.innings.at(-1)!, first = after.innings[0]!, team = ball.battingTeam, name = ball.striker.split(' ').at(-1)!;
  const over = all.filter((b) => b.over === ball.over), last = ball.over === 20, ended = inningsOver(after);
  const chasing = ball.innings === 2, need = first.runs + 1 - now.runs, left = 120 - now.legalBalls, rate = need / left;   // runs needed off every ball
  const dots = streak(all, dot), hits = streak(all, boundary), quiet = before.length - 1 - before.findLastIndex(boundary);
  const row = all.slice(-hits), same = hits < 2 ? '' : row.every((b) => b.runsBat === 4) ? 'fours' : row.every((b) => b.runsBat === 6) ? 'sixes' : '';   // '' when they are mixed
  const byBoth = hits >= 2 && all.at(-2)!.striker !== ball.striker;   // the last two boundaries came from different batters
  const lately = all.slice(-12).filter((b) => b.wicket).length;

  const mood: Mood = last ? 'last over'
    : chasing && ball.over >= 12 && rate > 2.2 ? 'desperate'
    : chasing && ball.over >= 8 && rate < 0.9 ? 'cruising'
    : chasing && ball.over >= 15 ? 'tense'
    : dots >= 3 || lately >= 2 ? 'pressure'
    : hits >= 2 || runs(over) >= 12 ? 'charge'
    : ball.over <= 6 ? 'powerplay' : ball.over >= 17 ? 'death' : 'building';

  // Most important first. Only a few are told, so the line does not turn into a list.
  const facts: (string | false)[] = [
    matchOver(after) && need > 0 && (need === 1 ? 'The match is tied.' : `${first.battingTeam} win the match by ${plural(need - 1, 'run')}.`),
    matchOver(after) && need <= 0 && `They win with ${plural(left, 'ball')} left.`,
    !chasing && ended && `That is the end of the innings. ${now.bowlingTeam} will need ${now.runs + 1} to win.`,
    !before.length && `This is the first ball of the innings.${chasing ? ` ${team} need ${first.runs + 1} to win.` : ''}`,
    last && !ended && 'It is the last over, so every run counts.',
    // Not on every ball, or each line would end with the same sum.
    chasing && !ended && (last || ball.ball === 6 || ((ball.over >= 15 || need <= 30) && (ball.ball === 3 || kindOf(ball) === 'wicket' || boundary(ball)))) && `${team} need ${need} more to win from ${plural(left, 'ball')}.`,
    ball.wicket !== null && lately >= 2 && `That is ${lately} wickets in the last ${plural(Math.min(all.length, 12), 'ball')}.`,
    ball.wicket !== null && partnership(all) >= 30 && `It ends a partnership of ${partnership(all)} runs.`,
    boundary(ball) && hits === 2 && (byBoth ? 'That is back-to-back boundaries for the team, one from each batter' : `That is back-to-back boundaries for ${name}`) + (same && `, both ${same}`) + '.',
    boundary(ball) && hits > 2 && `That is ${hits} boundaries in a row${byBoth ? ' for the team' : ''}${same && `, all ${same}`}.`,
    boundary(ball) && hits === 1 && quiet >= 10 && `It is the first boundary in ${quiet + 1} balls, so it eases the pressure.`,
    dots >= 3 && `That is ${dots} dot balls in a row, so the pressure is building.`,
    !ball.extra && ball.ball === 6 && !ended && `That is the end of over ${ball.over}, with ${plural(runs(over), 'run')} from it. ${team} are ${ball.totalRuns}/${ball.totalWickets}.`,
    ball.ball < 6 && runs(over) >= 12 && `That is ${runs(over)} runs from this over already.`,
    !ball.wicket && newBatter(all) && `${name} is new at the crease.`,
    !ball.wicket && near(after, ball) !== null && `${name} is on ${near(after, ball)}, close to a big mark.`,
    boundary(ball) && score(after, ball).runs >= 20 && `${name} moves to ${score(after, ball).runs} off ${score(after, ball).balls} balls.`,
  ];
  const kind = kindOf(ball), meaning = ended ? '' : kind === 'extra' ? 'It is a free run for the batting side.' : MEANING[mood][kind];
  const words = [
    ball.over <= 6 && 'powerplay', ball.over >= 17 && 'death overs', last && 'last over final over', chasing && 'target required', ball.detail.position === 'wicketkeeper' && 'gloves',
    ['last over', 'tense', 'desperate', 'pressure'].includes(mood) && 'pressure', (ball.over <= 2 || ball.ball === 1) && 'start starts begins',
    before.length && kindOf(before.at(-1)!) === kind && before.at(-1)!.runsBat === ball.runsBat && before.at(-1)!.striker === ball.striker && 'another', dots >= 2 && 'in a row back-to-back',
  ];
  return { mood, facts: facts.filter(Boolean).slice(0, 2).join(' '), meaning, words: words.filter(Boolean).join(' ') };
}

const score = (after: Match, ball: Ball) => after.innings.at(-1)!.batters.find((b) => b.name === ball.striker)!;
const near = (after: Match, ball: Ball) => { const { runs: n } = score(after, ball); return (n >= 45 && n < 50) || (n >= 95 && n < 100) ? n : null; };
/** Runs since the wicket before this one. */
const partnership = (all: Ball[]) => runs(all.slice(all.slice(0, -1).findLastIndex((b) => b.wicket) + 1));
const newBatter = (all: Ball[]) => all.length > 1 && Boolean(all.at(-2)!.wicket) && !all.slice(0, -1).some((b) => b.striker === all.at(-1)!.striker || b.nonStriker === all.at(-1)!.striker);
