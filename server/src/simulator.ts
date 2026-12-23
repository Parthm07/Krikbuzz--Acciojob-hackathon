import type { Outcome } from './scorer.ts';

// Chances out of 100, close to a real T20.
const CHANCES = [
  ['0', 31], ['1', 29], ['2', 9], ['3', 2], ['4', 12], ['6', 6], ['wicket', 5], ['wide', 3], ['no_ball', 3],
] as const;
const DISMISSALS = ['bowled', 'caught at long-on', 'lbw', 'caught behind', 'run out'];
const REVIEWABLE = new Set(['lbw', 'caught behind']);

/** Makes up one delivery. `random` can be replaced in tests. */
export function randomOutcome(random: () => number = Math.random): Outcome {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  let roll = random() * 100;
  const kind = CHANCES.find(([, chance]) => (roll -= chance) < 0)![0];

  if (kind === 'wide') return { runsBat: 0, extra: 'wide', wicket: null, review: null };
  if (kind === 'no_ball') return { runsBat: pick([0, 0, 1, 4, 6]), extra: 'no_ball', wicket: null, review: null };
  if (kind === 'wicket') {
    const wicket = pick(DISMISSALS);
    return { runsBat: 0, extra: null, wicket, review: REVIEWABLE.has(wicket) && random() < 0.4 ? 'out' : null };
  }
  const runsBat = Number(kind);
  return { runsBat, extra: null, wicket: null, review: runsBat === 0 && random() < 0.04 ? 'not_out' : null };
}
