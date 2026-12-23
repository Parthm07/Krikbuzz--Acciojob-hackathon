import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import { describe } from './ai/commentary.ts';
import { loadMatch, saveBall, type SavedBall } from './balls.ts';
import { pool } from './db.ts';
import { savedLibrary, type Library } from './library.ts';
import { matchOver, newMatch, play } from './scorer.ts';
import { randomOutcome } from './simulator.ts';

interface Options {
  matchId: string;
  onBall: (ball: SavedBall) => void;      // called only after the ball is saved
  onError: (err: unknown) => void;
  ballMs?: number;        // the brief asks for at least one ball every 3 seconds
  library?: Library;      // where to get matches written in advance
  keepRuns?: number;      // older matches to keep. 74 is about 12 hours
}

const LOCK = 727002;
const RETRY_MS = 250;   // a standby server must take over inside the 3 second limit

/**
 * Keeps one match going forever. Run it on every server: a database lock lets only one of them bowl,
 * and another takes over when that one stops.
 *
 * Matches come from the library, where AI has already written the commentary, so commentary can never delay a ball.
 * After the last one it starts again from the first, as new matches with new seq and run numbers.
 */
export function startEngine({ matchId, onBall, onError, ballMs = 2500, library = savedLibrary, keepRuns = 74 }: Options) {
  const stop = new AbortController();
  const wait = (ms: number) => sleep(ms, undefined, { signal: stop.signal }).catch(() => {});

  async function bowl(client: PoolClient) {
    // Pick up where the saved balls end.
    let { match, seq, balls: saved } = await loadMatch(client, matchId);
    let script = await library(client, match.run);
    // Finish the match we were in, unless the library has changed since it started.
    const same = saved.every((ball, i) => isDeepStrictEqual(script[i]?.detail, ball.detail));
    script = same ? script.slice(saved.length) : [];

    while (!stop.signal.aborted) {
      const started = Date.now();
      if (matchOver(match)) {
        match = newMatch(match.run + 1);
        script = await library(client, match.run);
        await client.query('DELETE FROM balls WHERE match_id = $1 AND run < $2', [matchId, match.run - keepRuns]);
      }
      const scripted = script.shift();
      const next = play(match, scripted ?? randomOutcome(match));
      const ball: SavedBall = { type: 'ball', seq: seq + 1, at: new Date().toISOString(), commentary: scripted?.commentary ?? describe(next.ball, next.match), ...next.ball };
      await saveBall(client, matchId, ball);
      match = next.match;
      seq = ball.seq;
      try { onBall(ball); } catch (err) { onError(err); }   // a listener must not stop the match
      await wait(ballMs - (Date.now() - started));
    }
  }

  const finished = (async () => {
    while (!stop.signal.aborted) {
      let client: PoolClient | undefined;
      try {
        client = await pool.connect();
        client.on('error', () => {});   // a dropped connection also fails the next query, which is handled below
        // The lock belongs to this connection, so it is freed if this server dies.
        const lock = async () => (await client!.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1, hashtext($2)) AS ok', [LOCK, matchId])).rows[0]!.ok;
        while (!stop.signal.aborted) {
          if (await lock()) await bowl(client);
          else await wait(RETRY_MS);
        }
      } catch (err) {
        onError(err);
        await wait(RETRY_MS);
      } finally {
        client?.release(true);   // close the connection, which frees the lock
      }
    }
  })();

  return { stop: () => { stop.abort(); return finished; } };
}
