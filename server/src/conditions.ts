import { teamsOf } from './teams.ts';

/** What is known before the first ball. A real feed would send this. Here it is made up once per match, then saved with ball 1. */
export interface Conditions {
  teams: string[];
  ground: string;
  city: string;
  pitch: string;
  weather: string;
  squareBoundary: number;     // metres
  straightBoundary: number;
  tossWinner: string;
  tossDecision: 'bat' | 'field';
}
/** The conditions and the opening words of the commentary. */
export type Intro = Conditions & { text: string };

const GROUNDS = ['City Lights Stadium', 'Lakeside Park', 'Palm Grove Ground', 'Station Road Stadium', 'Old Mill Oval', 'Temple Road Ground'];   // none of these are real
const PITCHES = ['dry with a few cracks, so spinners should enjoy it', 'flat and hard, so it should be good for batting', 'green with some grass on it, so fast bowlers should enjoy it', 'slow and low, so timing the ball will not be easy'];
const WEATHER = ['a clear, cool evening', 'a warm and humid evening', 'a cloudy evening with a light breeze', 'a hot, dry evening'];

/** The same match number always gives the same conditions, so they cannot change after a restart. */
export function conditionsOf(run: number): Conditions {
  const pick = (salt: number, n: number) => (Math.imul(run * 31 + salt, 2654435761) >>> 8) % n;
  const teams = teamsOf(run).map((t) => t.name);
  const first = (run - 1) % 2, chose = pick(5, 2) === 0;   // the side batting first is fixed, so the toss has to agree with it
  return {
    teams, ground: GROUNDS[pick(1, GROUNDS.length)]!, city: teams[pick(7, 2)]!.split(' ')[0]!, pitch: PITCHES[pick(2, PITCHES.length)]!, weather: WEATHER[pick(3, WEATHER.length)]!,
    squareBoundary: 60 + pick(4, 9), straightBoundary: 70 + pick(6, 9),
    tossWinner: teams[chose ? first : 1 - first]!, tossDecision: chose ? 'bat' : 'field',
  };
}
