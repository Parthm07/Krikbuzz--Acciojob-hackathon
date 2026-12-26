import type { FastifyInstance } from 'fastify';
import type { Ask } from './ai/llm.ts';
import { moderate } from './ai/moderation.ts';
import { requireUser } from './auth.ts';
import { pool } from './db.ts';
import type { Hub } from './hub.ts';
import { limiter } from './limit.ts';

/** One chat message, as fans get it from the API and over WebSocket. */
export interface ChatMessage { type: 'chat'; id: number; userId: string; name: string; text: string; at: string }

const MAX = 5, WINDOW_MS = 10_000;   // messages one fan may send in this time
const NEWEST = 50;                   // shown when the chat is opened
const TOO_FAST = { error: 'You can send 5 messages every 10 seconds. Please wait a moment.' };

/** Spaces and line breaks become one space. Characters that are invisible or turn text around are removed, but not the ones that join emojis or Hindi letters. */
export const tidy = (text: string) => text.replace(/[\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '').replace(/[\p{Cc}\s]+/gu, ' ').trim();

export async function chatRoutes(app: FastifyInstance, { hubs, ask }: { hubs: Map<string, Hub>; ask: Ask }) {
  type Params = { id: string };
  const noMatch = { error: 'Match not found' };
  const maySend = limiter(MAX, WINDOW_MS);   // blocked messages count too, so nobody can use up the free AI limit

  app.post<{ Params: Params; Body: { text: string } }>('/api/matches/:id/chat', {
    preHandler: requireUser,
    schema: { body: { type: 'object', required: ['text'], properties: { text: { type: 'string', maxLength: 500 } } } },
  }, async (req, reply) => {
    const { id } = req.params, user = req.user!, hub = hubs.get(id), text = tidy(req.body.text);
    if (!hub) return reply.code(404).send(noMatch);
    if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(text)) return reply.code(400).send({ error: 'Write a message first.' });
    if (!maySend(`${id} ${user.id}`)) return reply.code(429).send(TOO_FAST);
    const { allowed, reason } = await moderate(ask, text, (err) => req.log.warn(err));
    if (!allowed) return reply.code(422).send({ error: 'This breaks the chat rules.', reason });
    // The limiter above only knows this server. The database counts what the fan sent through any of them.
    const { rows: [saved] } = await pool.query<{ id: number; at: Date }>(
      `INSERT INTO chat_messages (match_id, user_id, text)
       SELECT $1, $2, $3 WHERE (SELECT count(*) FROM chat_messages WHERE match_id = $1 AND user_id = $2 AND created_at > now() - interval '${WINDOW_MS} milliseconds') < ${MAX}
       RETURNING id::int, created_at AS at`, [id, user.id, text]);
    if (!saved) return reply.code(429).send(TOO_FAST);
    const message: ChatMessage = { type: 'chat', id: saved.id, userId: user.id, name: user.name, text, at: saved.at.toISOString() };
    hub.share(message);   // everyone sees it only now: checked and saved
    return reply.code(201).send({ message });
  });

  /** The newest messages, oldest first. New ones come over WebSocket. */
  app.get<{ Params: Params }>('/api/matches/:id/chat', async (req, reply) => {
    const { id } = req.params;
    if (!hubs.has(id)) return reply.code(404).send(noMatch);
    const { rows } = await pool.query<Omit<ChatMessage, 'type' | 'at'> & { at: Date }>(
      `SELECT c.id::int, c.user_id AS "userId", u.name, c.text, c.created_at AS at
       FROM chat_messages c JOIN users u ON u.id = c.user_id WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT ${NEWEST}`, [id]);
    return { messages: rows.reverse().map((m): ChatMessage => ({ type: 'chat', ...m, at: m.at.toISOString() })) };
  });
}
