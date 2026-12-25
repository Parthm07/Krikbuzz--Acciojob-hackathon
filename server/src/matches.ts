import type { FastifyInstance } from 'fastify';
import { answer } from './ai/ask.ts';
import { AiUnavailable, type Ask } from './ai/llm.ts';
import { ballsAfter, loadMatch, wrapOfRun } from './balls.ts';
import { pool } from './db.ts';
import type { Hub } from './hub.ts';
import { limiter } from './limit.ts';
import { parseSince } from './ws.ts';

interface MatchRow { id: string; name: string; teamA: string; teamB: string }
const listMatches = async () => (await pool.query<MatchRow>('SELECT id, name, team_a AS "teamA", team_b AS "teamB" FROM matches ORDER BY created_at, id')).rows;

/** The full scorecard at one moment. A fan opens on this, then connects with since=seq, so no ball is missed in between. */
async function readScorecard(matchId: string) {
  const { match, seq, balls } = await loadMatch(pool, matchId);
  const [recent, lastWrap] = await Promise.all([ballsAfter(pool, matchId, Math.max(0, seq - 24), 24), wrapOfRun(pool, matchId, match.run - 1)]);
  return { seq, run: match.run, innings: match.innings, intro: balls[0]?.intro ?? null, lastWrap, recent };
}

/** Many fans open the page at once, so they share one read per second. A slightly old scorecard is fine, since the live feed carries on from its seq. */
const cache = new Map<string, { at: number; value: ReturnType<typeof readScorecard> }>();
function scorecard(matchId: string) {
  const hit = cache.get(matchId);
  if (hit && Date.now() - hit.at < 1000) return hit.value;
  const value = readScorecard(matchId);
  cache.set(matchId, { at: Date.now(), value });
  value.catch(() => cache.delete(matchId));
  return value;
}

export async function matchRoutes(app: FastifyInstance, { hubs, ask }: { hubs: Map<string, Hub>; ask: Ask }) {
  const mayAsk = limiter(15, 60_000);   // per person, so nobody can use up the free AI limit for everyone

  app.get('/api/matches', async () => ({ matches: await listMatches() }));

  app.get<{ Params: { id: string } }>('/api/matches/:id', async (req, reply) => {
    const match = (await listMatches()).find((m) => m.id === req.params.id);
    if (!match) return reply.code(404).send({ error: 'Match not found' });
    return { match, scorecard: await scorecard(match.id) };
  });

  app.get<{ Params: { id: string }; Querystring: { since?: string } }>('/api/matches/:id/balls', async (req, reply) => {
    const since = parseSince(req.query.since);
    if (since === undefined) return reply.code(400).send({ error: 'since must be a whole number' });
    const hub = hubs.get(req.params.id);
    if (!hub) return reply.code(404).send({ error: 'Match not found' });
    return reply.type('application/json; charset=utf-8').send(`{"balls":[${hub.after(since ?? 0).join()}]}`);   // the balls are JSON already
  });

  app.post<{ Params: { id: string }; Body: { question: string } }>('/api/matches/:id/ask', {
    schema: { body: { type: 'object', required: ['question'], properties: { question: { type: 'string', minLength: 1, maxLength: 200, pattern: '\\S' } } } },
  }, async (req, reply) => {
    const { id } = req.params;
    if (!hubs.has(id)) return reply.code(404).send({ error: 'Match not found' });
    if (!mayAsk(req.ip)) return reply.code(429).send({ error: 'That is a lot of questions. Please wait a minute.' });
    try {
      return { answer: await answer(ask, req.body.question, () => loadMatch(pool, id), (problem) => req.log.warn({ problem }, 'Ask: the AI made a mistake')) };
    } catch (err) {
      if (!(err instanceof AiUnavailable)) throw err;
      return reply.code(503).send({ error: 'Ask is busy right now. Please try again in a minute.' });
    }
  });
}
