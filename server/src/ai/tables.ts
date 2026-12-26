import type { SavedBall } from '../balls.ts';
import { adviceFor } from '../conditions.ts';
import { matchOver, type Match } from '../scorer.ts';

/**
 * The match as tables, for "Ask the match". The AI is given SCHEMA and writes a query. It never sees the rows.
 * Keep SCHEMA and tables() the same.
 */
export const SCHEMA = `conditions: one row about the match, known before the first ball
  ground, city, pitch (a description), pitch_advice (a sentence: who the pitch helps, which ball to bowl on it, why), pitch_so_far (a sentence: how that ball has really done in this match), weather (a description), square_boundary (metres), straight_boundary (metres), toss_winner (team), toss_decision ('bat' or 'field')
innings: one row per innings that has started
  innings (1 or 2), current (1 for the innings being played or played last, else 0), team, opponent, runs, wickets, overs (text such as '12.3'), run_rate, extras, fours, sixes, target, runs_needed, balls_left, required_rate (these four are null in innings 1), match_status ('in progress' or 'finished'), winner (null until the match is finished, 'tie' if level)
batting: one row per batter who has come in
  innings, team, player, position (1 to 11), runs, balls, fours, sixes, strike_rate, status ('batting', 'out' or 'not out'), on_strike (1 or 0), how_out (such as 'caught', null if not out), out_to_bowler, caught_or_run_out_by
bowling: one row per bowler who has bowled
  innings, team (the bowling team), player, overs (text), balls, runs, wickets, economy, dot_balls, wides, no_balls
players: what each player did in one innings, for "best player", "man of the match" and fielding questions
  innings, team, player, runs, wickets, catches, did (text: all the player has done in the whole match, such as '54 runs, 2 wickets'), points (only for ordering, never shown to fans)
partnerships: one row per pair of batters
  innings, team, wicket_number (1 for the opening pair), batter_1, batter_2, runs (with extras), balls, unbroken (1 if still batting together, else 0)
balls: one row per ball
  seq (order), innings, over (1 to 20), ball (1 to 6), team (batting), batter, bowler (there is no player column here: use one of these two), runs (off the bat), extras, total (runs + extras), extra_type ('wide', 'no_ball' or null), wicket (how, or null), player_out, strike_rotated (1 if the batters ran an odd number of runs and so changed ends, else 0), review (DRS: 'out', 'not_out' or null), bowling_style ('fast', 'medium pace', 'off spin' or 'leg spin'), speed (km/h), length ('yorker', 'full', 'good length', 'back of a length' or 'short'), line ('on off stump', 'on middle stump', 'outside off', 'on the pads', 'down the leg side' or 'far outside off'), shot ('cover drive', 'straight drive', 'square cut', 'late cut', 'pull', 'flick', 'leg glance', 'lofted drive', 'slog sweep', 'defensive push', or null when the bat did not touch it), position (where it was fielded), fielder, team_runs and team_wickets (score after the ball), commentary`;

type Value = string | number | null;
export interface Table { name: string; columns: string[]; rows: Value[][] }

const overs = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;
const rate = (a: number, b: number, times: number) => (b ? Math.round(a / b * times * 100) / 100 : null);

/** How the ball that suits this pitch has done so far, next to all the others. */
function soFar(pitch: string, balls: SavedBall[]): string {
  const advice = adviceFor(pitch), suits = (b: SavedBall) => advice!.styles.includes(b.detail.style) && advice!.lengths.includes(b.detail.length);
  const figures = (of: SavedBall[]) => {
    const legal = of.filter((b) => !b.extra).length, wickets = of.filter((b) => b.wicket && b.wicket !== 'run out').length;
    return { legal, text: `${wickets} ${wickets === 1 ? 'wicket' : 'wickets'} in ${legal} balls, at ${(of.reduce((n, b) => n + b.runsBat + b.extras, 0) / legal * 6).toFixed(1)} runs an over` };
  };
  if (!advice) return 'There is no advice saved for this pitch.';
  const these = figures(balls.filter(suits)), rest = figures(balls.filter((b) => !suits(b)));
  if (these.legal < 6 || rest.legal < 6) return `It is too early to say how ${advice.ball} are doing.`;
  return `In this match ${advice.ball} have taken ${these.text}. All other balls: ${rest.text}.`;
}

export function tables(match: Match, balls: SavedBall[]): Table[] {
  const rows: Record<string, Record<string, Value>[]> = { conditions: [], innings: [], batting: [], bowling: [], players: [], partnerships: [], balls: [] };
  const first = match.innings[0]!, over = matchOver(match);

  const c = balls[0]?.intro;   // saved with the first ball
  if (c) rows.conditions!.push({ ground: c.ground, city: c.city, pitch: c.pitch, pitch_advice: adviceFor(c.pitch)?.advice ?? null, pitch_so_far: soFar(c.pitch, balls), weather: c.weather, square_boundary: c.squareBoundary, straight_boundary: c.straightBoundary, toss_winner: c.tossWinner, toss_decision: c.tossDecision });

  match.innings.forEach((side, i) => {
    const innings = i + 1, of = balls.filter((b) => b.innings === innings), now = i === match.innings.length - 1;
    const sum = (key: 'fours' | 'sixes') => side.batters.reduce((n, b) => n + b[key], 0);
    const target = i ? first.runs + 1 : null, needed = target && Math.max(0, target - side.runs), left = i ? 120 - side.legalBalls : null;
    rows.innings!.push({
      innings, current: now ? 1 : 0, team: side.battingTeam, opponent: side.bowlingTeam, runs: side.runs, wickets: side.wickets,
      overs: overs(side.legalBalls), run_rate: rate(side.runs, side.legalBalls, 6), extras: side.extras, fours: sum('fours'), sixes: sum('sixes'),
      target, runs_needed: needed, balls_left: left, required_rate: needed && left ? rate(needed, left, 6) : null,
      match_status: over ? 'finished' : 'in progress',
      winner: !over ? null : match.innings[1]!.runs === first.runs ? 'tie' : match.innings[1]!.runs > first.runs ? first.bowlingTeam : first.battingTeam,
    });

    const crease = [side.batters[side.striker], side.batters[side.nonStriker]];
    side.batters.forEach((b, n) => {
      const end = of.find((x) => x.playerOut === b.name), helped = end && !['bowled', 'lbw'].includes(end.wicket!);
      if (!b.balls && !end && !crease.includes(b)) return;   // has not come in yet
      rows.batting!.push({
        innings, team: side.battingTeam, player: b.name, position: n + 1, runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes, strike_rate: rate(b.runs, b.balls, 100),
        status: end ? 'out' : now && !over ? 'batting' : 'not out', on_strike: !end && now && !over && b === crease[0] ? 1 : 0,
        how_out: end?.wicket ?? null, out_to_bowler: end && end.wicket !== 'run out' ? end.bowler : null, caught_or_run_out_by: helped ? end.detail.fielder : null,
      });
    });

    for (const b of side.bowlers) {
      const own = of.filter((x) => x.bowler === b.name);
      if (own.length) rows.bowling!.push({
        innings, team: side.bowlingTeam, player: b.name, overs: overs(b.balls), balls: b.balls, runs: b.runs, wickets: b.wickets, economy: rate(b.runs, b.balls, 6),
        dot_balls: own.filter((x) => !x.runsBat && !x.extras).length, wides: own.filter((x) => x.extra === 'wide').length, no_balls: own.filter((x) => x.extra === 'no_ball').length,
      });
    }

    // A pair ends when a wicket falls.
    for (let from = 0, pair = 1; from < of.length; pair++) {
      const end = of.findIndex((b, n) => n >= from && b.wicket), stand = of.slice(from, end < 0 ? undefined : end + 1);
      rows.partnerships!.push({
        innings, team: side.battingTeam, wicket_number: pair, batter_1: stand[0]!.striker, batter_2: stand[0]!.nonStriker,
        runs: stand.reduce((n, b) => n + b.runsBat + b.extras, 0), balls: stand.filter((b) => b.extra !== 'wide').length, unbroken: end < 0 ? 1 : 0,
      });
      from += stand.length;
    }

    const add = (team: string, player: string, runs: number, wickets: number, catches: number, more = 0) =>
      rows.players!.push({ innings, team, player, runs, wickets, catches, points: runs + more + 25 * wickets + 10 * catches });   // 1 more per four and 2 per six
    for (const b of side.batters) if (b.balls) add(side.battingTeam, b.name, b.runs, 0, 0, b.fours + 2 * b.sixes);
    const fielders = new Set([...of.map((b) => b.bowler), ...of.filter((b) => b.wicket).map((b) => b.detail.fielder)]);
    for (const name of fielders) if (name) add(side.bowlingTeam, name, 0, side.bowlers.find((b) => b.name === name)?.wickets ?? 0, of.filter((b) => b.wicket?.startsWith('caught') && b.detail.fielder === name).length);
  });

  // A player bats in one innings and fields in the other, so what they did is added up over both.
  for (const p of rows.players!) {
    const total = (key: 'runs' | 'wickets' | 'catches') => rows.players!.filter((x) => x.player === p.player).reduce((n, x) => n + Number(x[key]), 0);
    const parts = ([['runs', 'run', 'runs'], ['wickets', 'wicket', 'wickets'], ['catches', 'catch', 'catches']] as const).map(([key, one, many]) => [total(key), one, many] as const).filter(([n]) => n);
    p.did = parts.map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(', ') || '0 runs';
  }

  for (const b of balls) rows.balls!.push({
    seq: b.seq, innings: b.innings, over: b.over, ball: b.ball, team: b.battingTeam, batter: b.striker, bowler: b.bowler, runs: b.runsBat, extras: b.extras, total: b.runsBat + b.extras,
    extra_type: b.extra, wicket: b.wicket, player_out: b.playerOut, strike_rotated: b.runsBat % 2 === 1 && !b.wicket ? 1 : 0, review: b.review, bowling_style: b.detail.style, speed: b.detail.speed, length: b.detail.length, line: b.detail.line,
    shot: b.detail.shot, position: b.detail.position, fielder: b.detail.fielder, team_runs: b.totalRuns, team_wickets: b.totalWickets, commentary: b.commentary,
  });

  const columns = (name: string) => SCHEMA.match(new RegExp(`^${name}:.*\\n(.*)$`, 'm'))![1]!.replace(/\([^)]*\)/g, '').split(/,| and /).map((c) => c.trim());
  return Object.entries(rows).map(([name, list]) => ({ name, columns: columns(name), rows: list.map((row) => columns(name).map((c) => row[c] ?? null)) }));
}
