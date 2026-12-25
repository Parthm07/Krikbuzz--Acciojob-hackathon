import { inningsOver, type Ball, type Match } from '../scorer.ts';

/** Nine ways to tell the story of a ball, and what the AI is told about each. */
export const STYLES = {
  roar: 'loud and joyful, full of excitement',
  heartbreak: 'feel for the batter who is out',
  suspense: 'build up the wait for the DRS decision, then reveal it',
  punch: 'quick, short sentences, like a fast bowler running in',
  analyst: 'explain why the ball or the shot worked, like a former player',
  question: 'open with a question, then answer it',
  voices: 'two commentators talking, written exactly as "A: ... B: ..."',
  humour: 'a light, kind joke about the ball, never an insult to a person',
  situation: 'say what happened, then what it means for the match',
} as const;
export type Style = keyof typeof STYLES;

/** The styles that suit a ball. A joke about a wicket or a roar for a dot ball would feel wrong. */
export function suitable(ball: Ball, after: Match): Style[] {
  if (ball.review) return ['suspense', 'voices'];
  if (ball.wicket) return ['heartbreak', 'voices', 'analyst'];
  if (ball.runsBat === 6) return ['roar', 'voices', 'analyst'];
  if (ball.runsBat === 4) return ['roar', 'analyst', 'question'];
  if (!ball.extra && (ball.ball === 6 || inningsOver(after))) return ['situation'];   // the end of an over
  if (ball.extra) return ['humour', 'punch'];
  const chase = ball.innings === 2 && ball.over >= 17 ? ['situation' as const] : [];
  return ball.runsBat ? ['question', 'punch', 'analyst', ...chase] : ['punch', 'humour', 'question', 'analyst', ...chase];
}

/** One of those at random, but not the same as the ball before unless nothing else suits. */
export function pickStyle(ball: Ball, after: Match, previous?: Style): Style {
  const all = suitable(ball, after), fresh = all.filter((s) => s !== previous), from = fresh.length ? fresh : all;
  return from[Math.floor(Math.random() * from.length)]!;
}
