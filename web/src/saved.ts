import type { State } from './feed';

/**
 * The match as this phone last saw it, kept so the scorecard opens without internet.
 * Raise the number in KEY when the shape of a ball or a match changes, so an old copy is not read by new code.
 */
type Saved = Pick<State, 'match' | 'intro' | 'lastWrap' | 'balls' | 'updatedAt'>;
const KEY = 'match-1';

export function saveMatch({ match, intro, lastWrap, balls, updatedAt }: State) {
  try { if (match) localStorage.setItem(KEY, JSON.stringify({ match, intro, lastWrap, balls, updatedAt } satisfies Saved)); } catch { /* private mode or no room: the live match works without it */ }
}
export function savedMatch(): Saved | null {
  try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null; } catch { return null; }
}
