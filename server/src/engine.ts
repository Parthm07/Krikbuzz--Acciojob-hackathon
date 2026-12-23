import { setTimeout as sleep } from 'node:timers/promises';
import type { PoolClient } from 'pg';
import { ballsOfRun, loadMatch, saveBall, type SavedBall } from './balls.ts';
import { pool } from './db.ts';
import { matchOver, newMatch, play } from './scorer.ts';
import { randomOutcome } from './simulator.ts';

interface Options {
  matchId: string;
  onBall: (ball: SavedBall) => void;      // called only after the ball is saved
  onError: (err: unknown) => void;
  ballMs?: number;        // the brief asks for at least one ball every 3 seconds
  repeatAfter?: number;   // matches to play before repeating them. Must be even, so the same team bats first in the repeat
}

const LOCK = 727002;
const RETRY_MS = 250;   // a standby server must take over inside the 3 second limit

/**
 * Keeps one match going forever. Run it on every server: a database lock lets only one of them bowl,
 * and another takes over when that one stops.
 *
 * After 74 matches (about 12 hours) it plays the same deliveries again as new matches, with new seq and run numbers.
 */
export function startEngine({ matchId, onBall, onError, ballMs = 2500, repeatAfter = 74 }: Options) {
  const stop = new AbortController();
  const wait = (ms: number) => sleep(ms, undefined, { signal: stop.signal }).catch(() => {});

  async function bowl(client: PoolClient) {
    // Pick up where the saved balls end.
    let { match, seq, played } = await loadMatch(client, matchId);
    const repeatOf = (run: number) => ballsOfRun(client, matchId, run - repeatAfter);
    let script = (await repeatOf(match.run)).slice(played);

    while (!stop.signal.aborted) {
      const started = Date.now();
      if (matchOver(match)) {
        match = newMatch(match.run + 1);
        script = await repeatOf(match.run);
        // This match's original is still needed. Anything older is not.
        await client.query('DELETE FROM balls WHERE match_id = $1 AND run < $2', [matchId, match.run - repeatAfter]);
      }
      const next = play(match, script.shift() ?? randomOutcome());
      const ball: SavedBall = { type: 'ball', seq: seq + 1, at: new Date().toISOString(), ...next.ball };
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
