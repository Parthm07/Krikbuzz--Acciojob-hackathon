import { inningsOver, type Ball, type Match } from '../scorer.ts';

/** Nine ways to tell the story of a ball, and what the AI is told about each. The app also lays each one out differently. */
export const STYLES = {
  roar: 'the headline is a shout of joy, the text rides the excitement',
  heartbreak: 'feel for the batter who is out',
  suspense: 'the text builds up the wait for the DRS decision, and the headline is the verdict. The headline is shown last',
  punch: 'very short, quick sentences, like a fast bowler running in. At most 16 words of text',
  analyst: 'the headline is the one thing to notice, the text says why the ball or the shot worked, like a former player',
  question: 'the headline is a question, and the text answers it',
  voices: 'the text is two commentators talking, written exactly as "A: ... B: ..."',
  humour: 'the text sets up a light, kind joke about the ball and the headline is the punchline. The headline is shown last. Never insult a person',
  situation: 'the headline is where the match stands, the text says what happened and what it means',
} as const;
export type Style = keyof typeof STYLES;

/** The styles that suit a ball, best ones first. A joke about a wicket or a roar for a dot ball would feel wrong. */
export function suitable(ball: Ball, after: Match): { best: Style[]; also: Style[] } {
  const also: Style[] = ['punch', 'question', 'analyst', 'voices'];
  if (ball.review) return { best: ['suspense'], also };
  if (ball.wicket) return { best: ['heartbreak', 'voices', 'analyst'], also };
  if (ball.runsBat >= 4) return { best: ['roar', 'voices', 'analyst'], also };
  if (!ball.extra && (ball.ball === 6 || inningsOver(after))) return { best: ['situation'], also };   // the end of an over
  return { best: [...also, 'humour'], also };
}

/** One of those at random. No style comes twice in an over while another one suits. */
export function pickStyle(ball: Ball, after: Match, used: Style[]): Style {
  const { best, also } = suitable(ball, after), fresh = (list: Style[]) => list.filter((s) => !used.includes(s));
  const from = [fresh(best), fresh(also), also.filter((s) => s !== used.at(-1))].find((list) => list.length)!;
  return from[Math.floor(Math.random() * from.length)]!;
}
