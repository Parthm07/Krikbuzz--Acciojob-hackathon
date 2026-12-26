import type { Pool, PoolClient } from 'pg';
import type { Style } from './ai/styles.ts';
import type { Intro } from './conditions.ts';
import type { Summary, Wrap } from './wrap.ts';
import { newMatch, play, type Ball, type Match } from './scorer.ts';

export type Db = Pick<Pool | PoolClient, 'query'>;

/** A saved ball, exactly as fans receive it over WebSocket and from the API. commentary is one or two short sentences and headline a catchy line. style is how it is told and shown. intro is on the first ball of a match, summary on the last of each innings, wrap on the last of all. */
export type SavedBall = { type: 'ball'; seq: number; at: string; commentary: string; headline: string; style: Style; intro: Intro | null; wrap: Wrap | null; summary: Summary | null } & Ball;

const COLUMNS = `seq, created_at AS "at", run, innings, over, ball, batting_team AS "battingTeam", bowling_team AS "bowlingTeam",
  striker, non_striker AS "nonStriker", bowler, runs_bat AS "runsBat", extras, extra_type AS extra, wicket,
  player_out AS "playerOut", review, total_runs AS "totalRuns", total_wickets AS "totalWickets", detail, commentary, headline, style, intro, wrap, summary`;

type Row = Omit<SavedBall, 'type' | 'at'> & { at: Date };
const toBall = ({ seq, at, ...ball }: Row): SavedBall => ({ type: 'ball', seq, at: at.toISOString(), ...ball });

/** Every ball after `since`, oldest first. */
export async function ballsAfter(db: Db, matchId: string, since: number, limit: number | null = null): Promise<SavedBall[]> {
  const { rows } = await db.query<Row>(`SELECT ${COLUMNS} FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT $3`, [matchId, since, limit]);
  return rows.map(toBall);
}

export async function ballsOfRun(db: Db, matchId: string, run: number): Promise<SavedBall[]> {
  const { rows } = await db.query<Row>(`SELECT ${COLUMNS} FROM balls WHERE match_id = $1 AND run = $2 ORDER BY seq`, [matchId, run]);
  return rows.map(toBall);
}

/** The wrap of one match, or null if it was not finished or is too old. */
export async function wrapOfRun(db: Db, matchId: string, run: number): Promise<Wrap | null> {
  return (await db.query<{ wrap: Wrap }>("SELECT wrap || jsonb_build_object('summary', summary) AS wrap FROM balls WHERE match_id = $1 AND run = $2 AND wrap IS NOT NULL", [matchId, run])).rows[0]?.wrap ?? null;
}

export async function lastBall(db: Db, matchId: string): Promise<{ seq: number; run: number } | undefined> {
  return (await db.query<{ seq: number; run: number }>('SELECT seq, run FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1', [matchId])).rows[0];
}

export async function saveBall(db: Db, matchId: string, b: SavedBall) {
  await db.query(
    `INSERT INTO balls (match_id, seq, created_at, run, innings, over, ball, batting_team, bowling_team, striker, non_striker, bowler,
                        runs_bat, extras, extra_type, wicket, player_out, review, total_runs, total_wickets, detail, commentary, headline, style, intro, wrap, summary)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27)`,
    [matchId, b.seq, b.at, b.run, b.innings, b.over, b.ball, b.battingTeam, b.bowlingTeam, b.striker, b.nonStriker, b.bowler,
      b.runsBat, b.extras, b.extra, b.wicket, b.playerOut, b.review, b.totalRuns, b.totalWickets, b.detail, b.commentary, b.headline, b.style, b.intro, b.wrap, b.summary]);
}

/** The match being played now, worked out by scoring its saved balls again. */
export async function loadMatch(db: Db, matchId: string): Promise<{ match: Match; seq: number; balls: SavedBall[] }> {
  const last = await lastBall(db, matchId);
  if (!last) return { match: newMatch(1), seq: 0, balls: [] };
  const balls = await ballsOfRun(db, matchId, last.run);
  const match = balls.reduce((m, ball) => play(m, ball).match, newMatch(last.run));
  return { match, seq: balls.at(-1)!.seq, balls };
}
