import { setTimeout as sleep } from 'node:timers/promises';
import type { PoolClient } from 'pg';
import { pool } from './db.ts';
import { matchOver, newMatch, play, type Ball, type Match, type Outcome } from './scorer.ts';
import { randomOutcome } from './simulator.ts';

export type SavedBall = Ball & { seq: number };

interface Options {
  matchId: string;
  onBall: (ball: SavedBall) => void;      // called only after the ball is saved
  onError: (err: unknown) => void;
  ballMs?: number;        // the brief asks for at least one ball every 3 seconds
  repeatAfter?: number;   // matches to play before repeating them. Must be even, so the same team bats first in the repeat
}

const LOCK = 727002;
const RETRY_MS = 250;   // a standby server must take over inside the 3 second limit

/** Outcomes already saved for one match, oldest first. */
async function savedOutcomes(client: PoolClient, matchId: string, run: number): Promise<Outcome[]> {
  const { rows } = await client.query<Outcome>(
    `SELECT runs_bat AS "runsBat", extra_type AS extra, wicket, review FROM balls WHERE match_id = $1 AND run = $2 ORDER BY seq`, [matchId, run]);
  return rows;
}

async function save(client: PoolClient, matchId: string, seq: number, b: Ball) {
  await client.query(
    `INSERT INTO balls (match_id, seq, run, innings, over, ball, batting_team, bowling_team, striker, non_striker, bowler,
                        runs_bat, extras, extra_type, wicket, player_out, review, total_runs, total_wickets)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
    [matchId, seq, b.run, b.innings, b.over, b.ball, b.battingTeam, b.bowlingTeam, b.striker, b.nonStriker, b.bowler,
      b.runsBat, b.extras, b.extra, b.wicket, b.playerOut, b.review, b.totalRuns, b.totalWickets]);
}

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
    // Pick up where the saved balls end, by scoring them again.
    const { rows: [last] } = await client.query<{ seq: number; run: number }>(
      'SELECT seq, run FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1', [matchId]);
    let seq = last?.seq ?? 0;
    const repeatOf = (run: number) => savedOutcomes(client, matchId, run - repeatAfter);

    let match: Match = newMatch(last?.run ?? 1);
    const played = await savedOutcomes(client, matchId, match.run);
    for (const outcome of played) match = play(match, outcome).match;
    let script = (await repeatOf(match.run)).slice(played.length);

    while (!stop.signal.aborted) {
      const started = Date.now();
      if (matchOver(match)) {
        match = newMatch(match.run + 1);
        script = await repeatOf(match.run);
        // This match's original is still needed. Anything older is not.
        await client.query('DELETE FROM balls WHERE match_id = $1 AND run < $2', [matchId, match.run - repeatAfter]);
      }
      const next = play(match, script.shift() ?? randomOutcome());
      await save(client, matchId, seq + 1, next.ball);
      match = next.match;
      seq++;
      try { onBall({ ...next.ball, seq }); } catch (err) { onError(err); }   // a listener must not stop the match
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
