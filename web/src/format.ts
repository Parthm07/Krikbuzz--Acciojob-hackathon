import type { LiveBall } from './feed';

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const overs = (legalBalls: number) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
export const label = (b: LiveBall) => `${b.over - 1}.${b.ball}`;
export const total = (b: LiveBall) => b.runsBat + b.extras;
export const sum = (balls: LiveBall[]) => balls.reduce((n, b) => n + total(b), 0);
export const shortTeam = (name: string) => name.slice(0, 3).toUpperCase();
export const sameOver = (a: LiveBall, b: LiveBall) => a.run === b.run && a.innings === b.innings && a.over === b.over;
/** Balls of the same over together, in the order given. */
export function byOver(balls: LiveBall[]): LiveBall[][] {
  const groups: LiveBall[][] = [];
  for (const b of balls) { const group = groups.at(-1); if (group && sameOver(group[0]!, b)) group.push(b); else groups.push([b]); }
  return groups;
}
/** W, 6 or 4: the balls that get their own colour. */
export const kind = (b: LiveBall) => (b.wicket ? 'W' : b.runsBat === 6 ? '6' : b.runsBat === 4 ? '4' : '');
export const short = (b: LiveBall) => (b.wicket ? 'W' : b.extra === 'wide' ? 'wd' : b.extra === 'no_ball' ? `nb${b.runsBat || ''}` : String(b.runsBat));
export const word = (b: LiveBall) => (b.review === 'not_out' ? 'Not out' : b.wicket ? 'Wicket' : b.extra === 'wide' ? 'Wide' : b.extra === 'no_ball' ? 'No-ball'
  : ['Dot ball', '1 run', '2 runs', '3 runs', 'Four', '5 runs', 'Six'][b.runsBat]!);
