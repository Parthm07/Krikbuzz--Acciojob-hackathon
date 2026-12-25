import type { Ball } from './scorer.ts';

/** The rules of predictions. The app uses the same ones, so a phone and the server never disagree. */
export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = typeof BUCKETS[number];
export interface OverId { run: number; innings: number; over: number }
type Last = Pick<Ball, 'run' | 'innings' | 'over' | 'ball' | 'extra' | 'totalWickets'> & { wrap: unknown };

export const sameOverId = (a: OverId, b: OverId) => a.run === b.run && a.innings === b.innings && a.over === b.over;
export const bucketOf = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');
/** 10 for the right bucket, 3 for the one beside it. */
export const pointsFor = (picked: Bucket, runs: number) => [10, 3, 0][Math.abs(BUCKETS.indexOf(picked) - BUCKETS.indexOf(bucketOf(runs)))]!;

const inningsEnds = (b: Last) => (b.innings === 2 ? Boolean(b.wrap) : b.totalWickets === 10 || (b.over === 20 && b.ball === 6 && !b.extra));
/** Did this ball finish its over? An innings can end in the middle of one. */
export const overEnds = (b: Last) => (b.ball === 6 && !b.extra) || inningsEnds(b);
/** The over fans can predict after this ball: the next one that has not started. After an innings it is over 1 of the next, also in a new match. */
export function nextOver(b: Last): OverId {
  if (!inningsEnds(b) && b.over < 20) return { run: b.run, innings: b.innings, over: b.over + 1 };
  return b.innings === 1 ? { run: b.run, innings: 2, over: 1 } : { run: b.run + 1, innings: 1, over: 1 };
}
