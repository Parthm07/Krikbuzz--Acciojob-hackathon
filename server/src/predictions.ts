import type { FastifyInstance } from 'fastify';
import { requireUser, userOf } from './auth.ts';
import { pool } from './db.ts';
import type { Hub } from './hub.ts';
import { BUCKETS, nextOver, sameOverId, type Bucket, type OverId } from './over-rules.ts';

export interface Standing { rank: number; userId: string; name: string; points: number }
/** The table of one match. Everyone starts from 0 in a new match, and the last table stays up until the first over of the new one is scored. */
export interface Table { run: number; players: number; leaderboard: Standing[] }
/** Sent to every fan when an over has been scored. */
export interface TableNews extends Table { type: 'leaderboard' }
/** runs is what the over made, or null if it has not been bowled. */
export interface Pick extends OverId { bucket: Bucket; points: number | null; runs: number | null }
export type Split = Record<Bucket, number>;

const TOP = 50;

/**
 * Gives points for every over that has ended and has none yet. It is one statement and safe to repeat,
 * so an over missed by a restart is scored with the next one. Returns how many predictions were scored.
 */
export async function scorePredictions(matchId: string, run: number): Promise<number> {
  const { rowCount } = await pool.query(
    `WITH overs AS (
       SELECT run, innings, over, sum(runs_bat + extras) AS runs, max(seq) AS last,
              count(*) FILTER (WHERE is_legal) = 6 OR max(total_wickets) = 10 OR bool_or(wrap IS NOT NULL) AS ended
       FROM balls WHERE match_id = $1 AND run BETWEEN $2 - 1 AND $2 GROUP BY 1, 2, 3
     ), results AS (
       SELECT run, innings, over, CASE WHEN runs <= 5 THEN 1 WHEN runs <= 10 THEN 2 ELSE 3 END AS bucket FROM overs WHERE ended
     )
     UPDATE predictions p
     SET points = CASE abs(r.bucket - array_position(ARRAY['0-5', '6-10', '11+'], p.bucket)) WHEN 0 THEN 10 WHEN 1 THEN 3 ELSE 0 END
     FROM results r
     WHERE p.match_id = $1 AND p.points IS NULL AND (p.run, p.innings, p.over) = (r.run, r.innings, r.over)`, [matchId, run]);
  if (rowCount) forgetTable(matchId);
  return rowCount ?? 0;
}

async function readStandings(matchId: string): Promise<{ run: number; all: Standing[] }> {
  const { rows } = await pool.query<Standing & { run: number }>(
    `SELECT p.run, p.user_id AS "userId", u.name, sum(p.points)::int AS points, rank() OVER (ORDER BY sum(p.points) DESC)::int AS rank
     FROM predictions p JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1 AND p.points IS NOT NULL
       AND p.run = (SELECT max(run) FROM predictions WHERE match_id = $1 AND points IS NOT NULL)
     GROUP BY p.run, p.user_id, u.name
     ORDER BY points DESC, count(*) FILTER (WHERE p.points = 10) DESC, max(p.created_at)`, [matchId]);
  return { run: rows[0]?.run ?? 0, all: rows.map(({ rank, userId, name, points }) => ({ rank, userId, name, points })) };
}
/** Many fans look right after an over, so they share one read. */
const cache = new Map<string, { at: number; value: ReturnType<typeof readStandings> }>();
export const forgetTable = (matchId: string) => { cache.delete(matchId); };
function standings(matchId: string) {
  const hit = cache.get(matchId);
  if (hit && Date.now() - hit.at < 1000) return hit.value;
  const value = readStandings(matchId);
  cache.set(matchId, { at: Date.now(), value });
  value.catch(() => forgetTable(matchId));
  return value;
}
export async function tableNews(matchId: string): Promise<TableNews> {
  const { run, all } = await standings(matchId);
  return { type: 'leaderboard', run, players: all.length, leaderboard: all.slice(0, TOP) };
}

/** How many fans picked each bucket for one over. */
async function splitOf(matchId: string, o: OverId): Promise<Split> {
  const { rows } = await pool.query<{ bucket: Bucket; n: number }>('SELECT bucket, count(*)::int AS n FROM predictions WHERE (match_id, run, innings, over) = ($1, $2, $3, $4) GROUP BY bucket', [matchId, o.run, o.innings, o.over]);
  return Object.fromEntries(BUCKETS.map((b) => [b, rows.find((r) => r.bucket === b)?.n ?? 0])) as Split;
}

export async function predictionRoutes(app: FastifyInstance, { hubs }: { hubs: Map<string, Hub> }) {
  type Params = { id: string };
  const noMatch = { error: 'Match not found' };
  const open = (hub: Hub): OverId => (hub.newest ? nextOver(hub.newest) : { run: 1, innings: 1, over: 1 });

  app.post<{ Params: Params; Body: { innings: number; over: number; bucket: Bucket } }>('/api/matches/:id/predictions', {
    preHandler: requireUser,
    schema: { body: { type: 'object', required: ['innings', 'over', 'bucket'], properties: { innings: { type: 'integer', minimum: 1, maximum: 2 }, over: { type: 'integer', minimum: 1, maximum: 20 }, bucket: { enum: BUCKETS } } } },
  }, async (req, reply) => {
    const { id } = req.params, { innings, over, bucket } = req.body, hub = hubs.get(id);
    if (!hub) return reply.code(404).send(noMatch);
    const next = open(hub), wanted = { run: next.run, innings, over };
    if (!sameOverId(wanted, next)) {
      const later = next.innings === 1 && next.over === 1 ? false : innings > next.innings || (innings === next.innings && over > next.over);
      return reply.code(409).send({ error: later ? `Only the next over is open: over ${next.over} of innings ${next.innings}.` : 'This over is locked. It has already started.' });
    }
    // Two rules are kept by the database itself: nothing is saved once the over has a ball, and one fan has one prediction per over.
    const { rowCount } = await pool.query(
      `INSERT INTO predictions (user_id, match_id, run, innings, over, bucket)
       SELECT $1, $2, $3, $4, $5, $6 WHERE NOT EXISTS (SELECT 1 FROM balls WHERE (match_id, run, innings, over) = ($2, $3, $4, $5))
       ON CONFLICT DO NOTHING`, [req.user!.id, id, next.run, innings, over, bucket]);
    if (!rowCount) {
      const mine = await pool.query('SELECT 1 FROM predictions WHERE (match_id, run, innings, over, user_id) = ($1, $2, $3, $4, $5)', [id, next.run, innings, over, req.user!.id]);
      return reply.code(409).send({ error: mine.rowCount ? 'You have already predicted this over.' : 'This over is locked. It has already started.' });
    }
    return reply.code(201).send({ prediction: { ...next, bucket, points: null, runs: null } satisfies Pick, split: await splitOf(id, next) });
  });

  /** My predictions, enough for a whole match, and how all fans picked for the over that is open. */
  app.get<{ Params: Params }>('/api/matches/:id/predictions', { preHandler: requireUser }, async (req, reply) => {
    const { id } = req.params, hub = hubs.get(id);
    if (!hub) return reply.code(404).send(noMatch);
    const { rows } = await pool.query<Pick>(
      `SELECT run, innings, over, bucket, points,
              (SELECT sum(runs_bat + extras)::int FROM balls b WHERE (b.match_id, b.run, b.innings, b.over) = (p.match_id, p.run, p.innings, p.over)) AS runs
       FROM predictions p WHERE user_id = $1 AND match_id = $2 ORDER BY run DESC, innings DESC, over DESC LIMIT 40`, [req.user!.id, id]);
    const next = open(hub);
    // Only someone who has picked may see what the others chose.
    return { predictions: rows, split: rows.some((p) => sameOverId(p, next)) ? await splitOf(id, next) : null };
  });

  /** Open to everyone. With a token it also says where you stand, even outside the top 50. */
  app.get<{ Params: Params }>('/api/matches/:id/leaderboard', async (req, reply) => {
    const { id } = req.params;
    if (!hubs.has(id)) return reply.code(404).send(noMatch);
    const { type: _, ...table } = await tableNews(id), user = await userOf(req);
    if (!user) return table;
    const { all } = await standings(id), me = all.find((s) => s.userId === user.id), next = me && all.findLast((s) => s.points > me.points);
    return { ...table, me: me ? { ...me, next: next ? { name: next.name, points: next.points } : null } : null };
  });
}
