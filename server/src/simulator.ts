import { nextBowler, type Match, type Outcome } from './scorer.ts';
import type { Style } from './teams.ts';

/** How a ball was bowled and played. Commentary may only describe what is written here. */
export interface Detail {
  style: Style;
  speed: number;             // km/h
  length: string;
  line: string;
  shot: string | null;       // null when the bat did not hit the ball
  event: string;             // what happened, in a few words
  position: string | null;   // fielding position the ball went to
  fielder: string | null;    // who fielded, caught or threw it
}

// Chances out of 100, close to a real T20.
const CHANCES = [
  ['0', 31], ['1', 29], ['2', 9], ['3', 2], ['4', 12], ['6', 6], ['wicket', 5], ['wide', 3], ['no_ball', 3],
] as const;
const SPEED: Record<Style, [number, number]> = { fast: [134, 148], 'medium pace': [120, 132], 'off spin': [84, 94], 'leg spin': [80, 92] };

interface Shot { name: string; lengths: string[]; line: string; near: string[]; deep: string[]; lofted?: boolean; spinOnly?: boolean }
const SHOTS: Shot[] = [
  { name: 'cover drive', lengths: ['full'], line: 'outside off', near: ['cover'], deep: ['deep cover'] },
  { name: 'straight drive', lengths: ['full'], line: 'on off stump', near: ['mid-off', 'mid-on'], deep: ['long-off', 'long-on'] },
  { name: 'square cut', lengths: ['short', 'back of a length'], line: 'outside off', near: ['point'], deep: ['deep point'] },
  { name: 'late cut', lengths: ['back of a length'], line: 'outside off', near: ['point'], deep: ['third man'] },
  { name: 'pull', lengths: ['short'], line: 'on middle stump', near: ['mid-wicket', 'square leg'], deep: ['deep mid-wicket', 'deep square leg'], lofted: true },
  { name: 'flick', lengths: ['full', 'good length'], line: 'on the pads', near: ['mid-wicket', 'square leg'], deep: ['deep mid-wicket', 'deep square leg'] },
  { name: 'leg glance', lengths: ['good length'], line: 'on the pads', near: ['square leg'], deep: ['fine leg'] },
  { name: 'lofted drive', lengths: ['full'], line: 'on off stump', near: ['mid-off', 'mid-on'], deep: ['long-off', 'long-on'], lofted: true },
  { name: 'slog sweep', lengths: ['full', 'good length'], line: 'on middle stump', near: ['mid-wicket'], deep: ['deep mid-wicket'], lofted: true, spinOnly: true },
];

/** Makes up the next delivery of a match. `random` can be replaced in tests. */
export function randomOutcome(match: Match, random: () => number = Math.random): Outcome {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const { bowler, style, keeper, fielders } = nextBowler(match);
  const [slow, quick] = SPEED[style];
  const speed = slow + Math.floor(random() * (quick - slow + 1));
  const spin = style.endsWith('spin');
  const ball = (length: string, line: string) => ({ style, speed, length, line, shot: null, position: null, fielder: null });
  /** A ball that was hit. Each position belongs to the same player all through an over. */
  const played = (where: 'near' | 'deep', event: string, lofted = false): Detail => {
    const shot = pick(SHOTS.filter((s) => (!lofted || s.lofted) && (!s.spinOnly || spin)));
    const position = pick(shot[where]);
    const names = fielders.filter((f) => f !== keeper);
    return { ...ball(pick(shot.lengths), shot.line), shot: shot.name, event, position, fielder: names[[...position].reduce((a, c) => a + c.charCodeAt(0), 0) % names.length]! };
  };
  const hit = (runs: number): Detail =>
    runs === 0 ? played('near', 'straight to the fielder')
    : runs === 6 ? { ...played('deep', 'over the rope', true), fielder: null }
    : runs === 4 ? { ...played('deep', 'along the ground to the rope'), fielder: null }
    : played(runs === 1 && random() < 0.5 ? 'near' : 'deep', 'fielded');

  let roll = random() * 100;
  const kind = CHANCES.find(([, chance]) => (roll -= chance) < 0)![0];
  const none = { extra: null, wicket: null, review: null } as const;

  if (kind === 'wide') {
    return { ...none, runsBat: 0, extra: 'wide', detail: { ...ball(pick(['full', 'good length', 'short']), pick(['down the leg side', 'far outside off'])), event: 'called wide' } };
  }
  if (kind === 'no_ball') {
    const runsBat = pick([0, 0, 1, 4, 6]);
    return { ...none, runsBat, extra: 'no_ball', detail: hit(runsBat) };
  }
  if (kind === 'wicket') {
    const review = random() < 0.4 ? 'out' : null;
    const attack = pick(['good length', 'full', 'yorker']);
    const wicket = pick(['bowled', 'lbw', 'caught behind', 'caught', 'caught', 'run out']);
    const out = { ...none, runsBat: 0, wicket };
    switch (wicket) {
      case 'bowled': return { ...out, detail: { ...ball(attack, 'on middle stump'), event: 'missed it and the stumps were hit' } };
      case 'lbw': return { ...out, review, detail: { ...ball(attack, 'on middle stump'), event: 'hit on the pad in front of the stumps' } };
      case 'caught behind': return { ...out, review, detail: { ...ball(pick(['good length', 'back of a length']), 'outside off'), event: 'edged behind', position: 'wicketkeeper', fielder: keeper } };
      case 'caught': return { ...out, detail: played('deep', 'hit in the air and caught', true) };
      default: return { ...out, detail: played('near', 'called for a quick single and run out by the throw') };
    }
  }
  const runsBat = Number(kind);
  if (runsBat) return { ...none, runsBat, detail: hit(runsBat) };
  const way = random();
  if (way < 0.12) return { ...none, runsBat, review: 'not_out', detail: { ...ball('good length', 'on the pads'), event: 'hit on the pad, but the ball was missing the stumps' } };
  if (way < 0.4) return { ...none, runsBat, detail: { ...ball(pick(['good length', 'back of a length']), 'outside off'), event: 'beat the bat', position: 'wicketkeeper', fielder: keeper } };
  if (way < 0.7) return { ...none, runsBat, detail: { ...ball('good length', 'on off stump'), shot: 'defensive push', event: 'defended back to the bowler', position: 'bowler', fielder: bowler } };
  return { ...none, runsBat, detail: hit(0) };
}
