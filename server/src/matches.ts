import type { FastifyInstance } from 'fastify';
import { answer, type Said } from './ai/ask.ts';
import { AiUnavailable, type Ask } from './ai/llm.ts';
import { requireAdmin } from './auth.ts';
import { loadMatch, wrapOfRun } from './balls.ts';
import { pool } from './db.ts';
import type { Hub } from './hub.ts';
import { addressOf, limiter } from './limit.ts';
import { teamsOf } from './teams.ts';
import { parseSince } from './ws.ts';

/** The matches, with the two teams playing now. Every time a match starts again it has two others. */
const listMatches = async () => (await pool.query<{ id: string; run: number }>('SELECT id, coalesce((SELECT run FROM balls WHERE match_id = m.id ORDER BY seq DESC LIMIT 1), 1) AS run FROM matches m ORDER BY created_at, id')).rows
  .map(({ id, run }) => { const [a, b] = teamsOf(run); return { id, name: `${a!.name} v ${b!.name}`, teamA: a!.name, teamB: b!.name }; });

/** The full scorecard at one moment. A fan opens on this, then connects with since=seq, so no ball is missed in between. */
async function readScorecard(matchId: string) {
  const { match, seq, balls } = await loadMatch(pool, matchId);
  const lastWrap = await wrapOfRun(pool, matchId, match.run - 1);
  // Only the newest balls, so the page opens fast. The app then reads the rest of this match from firstSeq.
  return { seq, firstSeq: balls[0]?.seq ?? 0, run: match.run, innings: match.innings, intro: balls[0]?.intro ?? null, lastWrap, recent: balls.slice(-24) };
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

export async function matchRoutes(app: FastifyInstance, { hubs, ask, bowlNow }: { hubs: Map<string, Hub>; ask: Ask; bowlNow: (matchId: string, balls: number) => boolean }) {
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

  // The match runs by itself. An admin can hurry it along by up to an over at a time.
  app.post<{ Params: { id: string }; Body: { balls?: number } | null }>('/api/matches/:id/simulate', {
    preHandler: requireAdmin,
    schema: { body: { type: ['object', 'null'], properties: { balls: { type: 'integer', minimum: 1, maximum: 6 } } } },
  }, async (req, reply) => {
    if (!hubs.has(req.params.id)) return reply.code(404).send({ error: 'Match not found' });
    const balls = req.body?.balls ?? 1;
    if (!bowlNow(req.params.id, balls)) return reply.code(503).send({ error: 'Another server is bowling this match. Please try again.' });
    return { simulating: true, balls };
  });

  app.post<{ Params: { id: string }; Body: { question: string; history?: Said[] } }>('/api/matches/:id/ask', {
    schema: { body: { type: 'object', required: ['question'], properties: {
      question: { type: 'string', minLength: 1, maxLength: 200, pattern: '\\S' },
      history: { type: 'array', maxItems: 10, items: { type: 'object', required: ['from', 'text'], properties: { from: { enum: ['fan', 'app'] }, text: { type: 'string', maxLength: 300 } } } },   // the last messages, so "what about his strike rate?" works
    } } },
  }, async (req, reply) => {
    const { id } = req.params;
    if (!hubs.has(id)) return reply.code(404).send({ error: 'Match not found' });
    if (!mayAsk(addressOf(req))) return reply.code(429).send({ error: 'That is a lot of questions. Please wait a minute.' });
    try {
      return { answer: await answer(ask, req.body.question, () => loadMatch(pool, id), (problem) => req.log.warn({ problem }, 'Ask: the AI made a mistake'), req.body.history) };
    } catch (err) {
      if (!(err instanceof AiUnavailable)) throw err;
      return reply.code(503).send({ error: 'Ask is busy right now. Please try again in a minute.' });
    }
  });
}
