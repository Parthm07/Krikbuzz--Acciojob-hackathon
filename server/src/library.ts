import { isDeepStrictEqual } from 'node:util';
import type { Pool } from 'pg';
import type { Style } from './ai/styles.ts';
import type { Db } from './balls.ts';
import type { Ball, Outcome } from './scorer.ts';

/** A ball played in advance. commentary is null when no AI line passed the checks. Older files call the headline iconic. style is there once a line written during a live match has replaced the first one. */
export type LibraryBall = Outcome & { commentary: string | null; headline?: string | null; iconic?: string | null; style?: Style };
/** The balls of match number `run`, or none if there is no library. */
export type Library = (db: Db, run: number) => Promise<LibraryBall[]>;

/** Which library match is played as match number $1. */
const ID = '1 + ($1 - 1) % (SELECT nullif(count(*) / 2 * 2, 0) FROM library)';

/**
 * Library matches are played in turn, then again from the first. An even number of them is used, because the teams take turns to bat first.
 * They are kept in the database and not in Git, because they hold the results of matches that fans will predict.
 */
export const savedLibrary: Library = async (db, run) => (await db.query<{ balls: LibraryBall[] }>(
  `SELECT balls FROM library WHERE id = ${ID}`, [run])).rows[0]?.balls ?? [];

/** A line the AI wrote during the match. index is the place of its ball in the library match, or null when the ball did not come from one. */
export interface LiveLine { index: number | null; ball: Ball; commentary: string; headline: string; style: Style }

/** Puts lines written live in the library, so the match has them when it is played again and no AI is asked. */
export async function keepLines(db: Pick<Pool, 'connect'>, lines: LiveLine[]) {
  for (const [run, group] of Map.groupBy(lines.filter((l) => l.index !== null), (l) => l.ball.run)) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const match = (await client.query<{ id: number; balls: LibraryBall[] }>(`SELECT id, balls FROM library WHERE id = ${ID} FOR UPDATE`, [run])).rows[0];
      for (const { index, ball, commentary, headline, style } of group) {
        const saved = match?.balls[index!];
        if (saved && isDeepStrictEqual(saved.detail, ball.detail)) Object.assign(saved, { commentary, headline, style });   // not if the library has changed since
      }
      if (match) await client.query('UPDATE library SET balls = $2 WHERE id = $1', [match.id, JSON.stringify(match.balls)]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}
