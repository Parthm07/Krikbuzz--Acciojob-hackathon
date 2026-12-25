import type { Db } from './balls.ts';
import type { Outcome } from './scorer.ts';

/** A ball played in advance. commentary is null when no AI line passed the checks. Older files call the headline iconic. */
export type LibraryBall = Outcome & { commentary: string | null; headline?: string | null; iconic?: string | null };
/** The balls of match number `run`, or none if there is no library. */
export type Library = (db: Db, run: number) => Promise<LibraryBall[]>;

/**
 * Library matches are played in turn, then again from the first. An even number of them is used, because the teams take turns to bat first.
 * They are kept in the database and not in Git, because they hold the results of matches that fans will predict.
 */
export const savedLibrary: Library = async (db, run) => (await db.query<{ balls: LibraryBall[] }>(
  `SELECT balls FROM library WHERE id = 1 + ($1 - 1) % (SELECT nullif(count(*) / 2 * 2, 0) FROM library)`, [run])).rows[0]?.balls ?? [];
