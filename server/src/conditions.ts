import { TEAMS } from './teams.ts';

/** What is known before the first ball. A real feed would send this. Here it is made up once per match, then saved with ball 1. */
export interface Conditions {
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

const GROUNDS = [   // none of these are real
  ['Harbour Lights Stadium', 'Mumbai'], ['Lighthouse Park', 'Chennai'], ['Palm Grove Ground', 'Mumbai'],
  ['Coconut Bay Stadium', 'Chennai'], ['Old Mill Oval', 'Mumbai'], ['Temple Road Ground', 'Chennai'],
] as const;
const PITCHES = ['dry with a few cracks, so spinners should enjoy it', 'flat and hard, so it should be good for batting', 'green with some grass on it, so fast bowlers should enjoy it', 'slow and low, so timing the ball will not be easy'];
const WEATHER = ['a clear, cool evening', 'a warm and humid evening', 'a cloudy evening with a light breeze', 'a hot, dry evening'];

/** The same match number always gives the same conditions, so they cannot change after a restart. */
export function conditionsOf(run: number): Conditions {
  const pick = (salt: number, n: number) => (Math.imul(run * 31 + salt, 2654435761) >>> 8) % n;
  const [ground, city] = GROUNDS[pick(1, GROUNDS.length)]!;
  const first = (run - 1) % 2, chose = pick(5, 2) === 0;   // the side batting first is fixed, so the toss has to agree with it
  return {
    ground, city, pitch: PITCHES[pick(2, PITCHES.length)]!, weather: WEATHER[pick(3, WEATHER.length)]!,
    squareBoundary: 60 + pick(4, 9), straightBoundary: 70 + pick(6, 9),
    tossWinner: TEAMS[chose ? first : 1 - first]!.name, tossDecision: chose ? 'bat' : 'field',
  };
}
