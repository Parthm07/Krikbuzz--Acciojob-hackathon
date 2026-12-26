import type { SavedBall } from '../balls.ts';
import { PLAYERS } from '../teams.ts';

/**
 * "How many yorkers and good length balls has Rao played?" is counted here, without AI, so it is exact and quick.
 * Every word of the question must be understood. If one is not, such as "for four", the answer is null and the AI gets the question.
 */
const KINDS: { words: RegExp; one: string; many: string; is: (b: SavedBall) => boolean; shot?: boolean }[] = [
  ...([['back of a length', /\b(?:back of a|short of a|back of) length\b/g], ['good length', /\bgood[ -]length\b/g], ['yorker', /\byorkers?\b/g], ['short', /\b(?:short(?:[ -]pitched)?|bouncers?)\b/g], ['full', /\bfull(?:er)?(?: length)?\b/g]] as const)
    .map(([length, words]) => ({ words, one: length === 'yorker' ? 'yorker' : `${length} ball`, many: length === 'yorker' ? 'yorkers' : `${length} balls`, is: (b: SavedBall) => b.detail.length === length })),
  ...['cover drive', 'straight drive', 'lofted drive', 'square cut', 'late cut', 'slog sweep', 'leg glance', 'flick', 'pull']
    .map((shot) => ({ words: new RegExp(`\\b${shot}s?(?: shots?)?\\b`, 'g'), one: shot, many: `${shot}s`, is: (b: SavedBall) => b.detail.shot === shot, shot: true })),
];
const FILLER = /\b(?:how many|number of|count(?: of)?|kitn[aei]|and|or|aur|the|an?|of|by|to|has|have|had|did|does|do|been|was|were|are|there|is|in|this|match|so far|till now|abhi tak|ab tak|total|times?|baar|balls?|gend(?:e|en)?|deliver(?:y|ies)|shots?|ne|ko|hai|hain|tha|the|thi|each|every|all|innings?(?= so far| now)|batsm[ae]n|batters?|bowlers?)\b/g;
const FACED = /\b(?:play(?:s|ed|ing)?|fac(?:e|es|ed|ing)|got|hit|khel[aei]+|maar[aei])\b/g, BOWLED = /\b(?:bowl(?:s|ed|ing)?|deliver(?:s|ed)?|daal[aei]|dal[aei]|phenk[aei]|fenk[aei])\b/g;

const surname = (name: string) => name.split(' ').at(-1)!;
const count = (n: number, one: string, many: string) => `${n || 'no'} ${n === 1 ? one : many}`;
const list = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]!);

/** question: in small letters, without punctuation. */
export function countBalls(question: string, balls: SavedBall[]): string | null {
  if (!/\b(?:how many|number of|count|kitn[aei])\b/.test(question)) return null;
  let rest = question.replaceAll('-', ' ');
  const asked = rest, kinds = KINDS.filter((k) => { const before = rest; rest = rest.replace(k.words, ' '); return rest !== before; })
    .sort((a, b) => asked.search(a.words) - asked.search(b.words));   // answered in the order they were asked
  const named = PLAYERS.flat().filter((p) => { const before = rest; rest = rest.replace(new RegExp(`\\b(to )?(?:[a-z] )?${surname(p).toLowerCase()}\\b`, 'g'), (_, to) => (to ? ' played ' : ' ')); return rest !== before; });
  const faced = FACED.test(rest) || kinds.every((k) => k.shot), bowled = BOWLED.test(rest);
  FACED.lastIndex = BOWLED.lastIndex = 0;   // a regex with g remembers where it stopped
  const everyone = /\b(?:batsm[ae]n|batters?)\b/.test(rest), left = rest.replace(FACED, ' ').replace(BOWLED, ' ').replace(FILLER, ' ').trim();
  if (left || !kinds.length || named.length > 1 || (named.length && !faced && !bowled) || (/\bbowlers?\b/.test(rest) && !named.length)) return null;

  const figures = (of: SavedBall[], batting: boolean) => list(kinds.map((k) => {
    const these = of.filter(k.is), runs = these.reduce((n, b) => n + b.runsBat + (batting ? 0 : b.extras), 0), wickets = these.filter((b) => b.wicket && b.wicket !== 'run out').length;
    const more = [`${runs} ${runs === 1 ? 'run' : 'runs'}`, wickets > 0 && (batting ? 'out' : `${wickets} ${wickets === 1 ? 'wicket' : 'wickets'}`)].filter(Boolean).join(', ');
    return `${count(these.length, k.one, k.many)}${these.length ? ` (${more})` : ''}`;
  }));

  const player = named[0], verb = kinds.every((k) => k.shot) ? 'played' : 'faced';
  if (player && faced) {   // a wide is not faced
    const own = balls.filter((b) => b.striker === player && b.extra !== 'wide');
    return own.length ? `${player} has ${verb} ${figures(own, true)}.` : `${player} has not faced a ball yet.`;
  }
  if (player) {
    const own = balls.filter((b) => b.bowler === player);
    return own.length ? `${player} has bowled ${figures(own, false)}.` : `${player} has not bowled yet.`;
  }
  if (everyone) {   // each batter of the innings being played
    const now = balls.filter((b) => b.innings === balls.at(-1)!.innings && b.extra !== 'wide'), names = [...new Set(now.map((b) => b.striker))];
    if (names.length) return [`Balls ${verb} in this innings`, ...names.map((n) => `• ${n}: ${figures(now.filter((b) => b.striker === n), true)}`)].join('\n');
  }
  const all = figures(balls, false);
  return `So far in this match: ${all}.`;
}
