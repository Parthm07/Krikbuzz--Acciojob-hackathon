import type { LiveBall } from './feed';

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** '40 seconds', '5 minutes', '3 hours' or '2 days'. */
export function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? plural(s, 'second') : s < 3600 ? plural(Math.floor(s / 60), 'minute') : s < 86_400 ? plural(Math.floor(s / 3600), 'hour') : plural(Math.floor(s / 86_400), 'day');
}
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
