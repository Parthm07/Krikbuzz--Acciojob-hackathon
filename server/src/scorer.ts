import type { Detail } from './simulator.ts';
import { STYLES, teamsOf } from './teams.ts';

/** What happened on one delivery. Everything else about a ball is worked out from this and the score so far. */
export interface Outcome {
  runsBat: number;
  extra: 'wide' | 'no_ball' | null;
  wicket: string | null;              // how the batter got out
  review: 'out' | 'not_out' | null;   // the final DRS decision, if there was a review
  detail: Detail;                     // for commentary only. It never affects the score
}
export interface Ball extends Outcome {
  run: number;       // which match this is, counting from 1
  innings: 1 | 2;
  over: number;      // 1 to 20
  ball: number;      // 1 to 6. A wide or no-ball has the number of the legal ball that follows
  battingTeam: string;
  bowlingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  extras: number;
  playerOut: string | null;
  totalRuns: number;      // innings score after this ball
  totalWickets: number;
}
export interface Batter { name: string; runs: number; balls: number; fours: number; sixes: number; out: string | null; how: string | null }   // how: 'c A. Name b B. Name'
export interface Bowler { name: string; balls: number; runs: number; wickets: number }
export interface Fall { runs: number; name: string; at: string }   // the score when a wicket fell, who was out, and the ball ('3.2')
export interface Innings {
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  extras: number;
  wides: number;        // the rest of the extras are no-balls
  legalBalls: number;
  batters: Batter[];
  bowlers: Bowler[];
  falls: Fall[];
  striker: number;      // position in batters
  nonStriker: number;
}
export interface Match { run: number; innings: Innings[] }

const MAX_BALLS = 20 * 6;

function newInnings(run: number, batting: number): Innings {
  const teams = teamsOf(run), bat = teams[batting]!, bowl = teams[1 - batting]!;
  return {
    battingTeam: bat.name, bowlingTeam: bowl.name, runs: 0, wickets: 0, extras: 0, wides: 0, legalBalls: 0, falls: [],
    batters: bat.players.map((name) => ({ name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null, how: null })),
    bowlers: bowl.players.slice(-5).map((name) => ({ name, balls: 0, runs: 0, wickets: 0 })),
    striker: 0, nonStriker: 1,
  };
}

/** The teams take turns to bat first. */
export const newMatch = (run: number): Match => ({ run, innings: [newInnings(run, (run - 1) % 2)] });

/** An innings ends after 20 overs, 10 wickets, or when the target is passed. */
export function inningsOver(match: Match): boolean {
  const now = match.innings.at(-1)!;
  const chased = match.innings.length === 2 && now.runs > match.innings[0]!.runs;
  return now.legalBalls === MAX_BALLS || now.wickets === 10 || chased;
}
export const matchOver = (match: Match): boolean => match.innings.length === 2 && inningsOver(match);

/** Five bowlers take turns, so each bowls four overs and never two in a row. */
const bowlerIndex = (i: Innings) => Math.floor(i.legalBalls / 6) % i.bowlers.length;
/** The innings the next ball belongs to, safe to change. */
const current = (match: Match, done: boolean) => (done ? newInnings(match.run, match.run % 2) : copy(match.innings.at(-1)!));

/** Who bowls the next ball, and who is in the field. */
export function nextBowler(match: Match) {
  const now = current(match, inningsOver(match)), i = bowlerIndex(now);
  const team = teamsOf(match.run).find((t) => t.name === now.bowlingTeam)!, bowler = now.bowlers[i]!.name;
  return { bowler, style: STYLES[i]!, keeper: team.keeper, fielders: team.players.filter((p) => p !== bowler) };
}

const copy = (i: Innings): Innings => ({ ...i, batters: i.batters.map((b) => ({ ...b })), bowlers: i.bowlers.map((b) => ({ ...b })), falls: [...i.falls] });

/** The way a scorecard writes it. */
function howOut(wicket: string, bowler: string, fielder: string | null): string {
  if (wicket === 'run out') return fielder ? `run out (${fielder})` : 'run out';
  if (wicket.startsWith('caught')) return fielder ? `c ${fielder} b ${bowler}` : `c & b ${bowler}`;
  return wicket === 'bowled' ? `b ${bowler}` : `${wicket} b ${bowler}`;
}

/** Applies one delivery. Returns a new match and leaves the old one alone, so a ball that fails to save changes nothing. */
export function play(before: Match, { runsBat, extra, wicket, review, detail }: Outcome): { match: Match; ball: Ball } {
  if (matchOver(before)) throw new Error('The match is over');
  const done = inningsOver(before);
  const now = current(before, done);
  const match = { run: before.run, innings: [...(done ? before.innings : before.innings.slice(0, -1)), now] };

  const over = Math.floor(now.legalBalls / 6) + 1;
  const ballNumber = (now.legalBalls % 6) + 1;
  const striker = now.batters[now.striker]!;
  const nonStriker = now.batters[now.nonStriker]!;
  const bowler = now.bowlers[bowlerIndex(now)]!;
  const extras = extra ? 1 : 0;

  striker.runs += runsBat;
  if (extra !== 'wide') striker.balls++;     // the batter faces a no-ball, but not a wide
  if (runsBat === 4) striker.fours++;
  if (runsBat === 6) striker.sixes++;
  bowler.runs += runsBat + extras;
  now.runs += runsBat + extras;
  now.extras += extras;
  if (extra === 'wide') now.wides++;
  if (!extra) { now.legalBalls++; bowler.balls++; }

  if (wicket) {
    striker.out = wicket;
    striker.how = howOut(wicket, bowler.name, detail.fielder);
    now.falls.push({ runs: now.runs, name: striker.name, at: `${over - 1}.${ballNumber}` });
    if (wicket !== 'run out') bowler.wickets++;
    now.wickets++;
    if (now.wickets < 10) now.striker = now.wickets + 1;   // the next batter in the order
  }
  const overEnds = !extra && now.legalBalls % 6 === 0;
  if ((runsBat % 2 === 1) !== overEnds) [now.striker, now.nonStriker] = [now.nonStriker, now.striker];   // an odd run and the end of an over cancel out

  return {
    match,
    ball: {
      run: match.run, innings: match.innings.length as 1 | 2, over, ball: ballNumber,
      battingTeam: now.battingTeam, bowlingTeam: now.bowlingTeam,
      striker: striker.name, nonStriker: nonStriker.name, bowler: bowler.name,
      runsBat, extras, extra, wicket, playerOut: wicket ? striker.name : null, review, detail,
      totalRuns: now.runs, totalWickets: now.wickets,
    },
  };
}
