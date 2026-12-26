import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isAbusive } from './ai/moderation.ts';
import { pool } from './db.ts';
import { addressOf, limiter } from './limit.ts';
import { checkPassword, hashPassword } from './password.ts';

export interface User { id: string; email: string; name: string; role: 'fan' | 'admin' }
declare module 'fastify' { interface FastifyRequest { user: User | null } }

const DAYS = 30;
const hashToken = (token: string) => createHash('sha256').update(token).digest();
const tokenOf = (req: FastifyRequest) => /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];

async function startSession(user: User) {
  const token = randomBytes(32).toString('base64url');   // random, so it says nothing and cannot be guessed
  await pool.query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '${DAYS} days')`, [hashToken(token), user.id]);
  return { token, user };
}

/** Who sent this, or null without a valid token. The role is read from the database every time, never from the phone. */
export async function userOf(req: FastifyRequest): Promise<User | null> {
  const token = tokenOf(req);
  if (!token) return null;
  const { rows } = await pool.query<User>('SELECT u.id, u.email, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()', [hashToken(token)]);
  return rows[0] ?? null;
}
/** Lets a request through only with a valid token. */
export async function requireUser(req: FastifyRequest, reply: FastifyReply) {
  req.user = await userOf(req);
  if (!req.user) return reply.code(401).send({ error: 'Please sign in first.' });
}
export async function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
  await requireUser(req, reply);
  if (!reply.sent && req.user!.role !== 'admin') return reply.code(403).send({ error: 'Only an admin can do this.' });
}

interface Login { email: string; password: string }
const text = { type: 'string', maxLength: 1000 };
const body = (...required: string[]) => ({ schema: { body: { type: 'object', required, properties: Object.fromEntries(required.map((k) => [k, text])) } } });
/** Copying an email from a chat can bring invisible characters with it. */
const cleanEmail = (email: string) => email.replace(/\p{C}/gu, '').trim().toLowerCase();

export async function authRoutes(app: FastifyInstance) {
  const mayTry = limiter(100, 60_000);           // per address. Many phones can share one
  const mayGuess = limiter(10, 15 * 60_000);     // wrong passwords for one account from one address
  const nobody = hashPassword('no such account');
  const busy = { error: 'Too many tries. Please wait a few minutes.' };

  app.post<{ Body: Login & { name: string } }>('/api/auth/signup', body('email', 'password', 'name'), async (req, reply) => {
    if (!mayTry(addressOf(req))) return reply.code(429).send(busy);
    const email = cleanEmail(req.body.email), { password } = req.body, name = req.body.name.replace(/[\p{C}\s]+/gu, ' ').trim();
    const problem = !name || name.length > 40 ? 'Enter a name of up to 40 letters.'
      : isAbusive(name) ? 'Please use another name.'   // everyone sees it in the chat and the leaderboard
      : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ? 'Enter a valid email.'
      : password.length < 8 || password.length > 128 ? 'Use 8 to 128 characters for the password.' : null;
    if (problem) return reply.code(400).send({ error: problem });
    // Everyone starts as a fan, whatever else was sent.
    const { rows } = await pool.query<User>('INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id, email, name, role', [email, name, await hashPassword(password)]);
    if (!rows[0]) return reply.code(409).send({ error: 'This email already has an account. Sign in instead.' });
    return reply.code(201).send(await startSession(rows[0]));
  });

  app.post<{ Body: Login }>('/api/auth/login', body('email', 'password'), async (req, reply) => {
    const email = cleanEmail(req.body.email), key = `${addressOf(req)} ${email}`;
    if (!mayTry(addressOf(req)) || !mayGuess(key)) return reply.code(429).send(busy);
    const { rows: [found] } = await pool.query<User & { hash: string | null }>('SELECT id, email, name, role, password_hash AS hash FROM users WHERE lower(email) = $1', [email]);
    // An unknown email takes as long and says the same, so nobody can find out who has an account.
    const right = await checkPassword(req.body.password, found?.hash ?? await nobody);
    if (!found?.hash || !right) return reply.code(401).send({ error: 'Wrong email or password.' });
    mayGuess.forget(key);
    await pool.query('DELETE FROM sessions WHERE expires_at < now()');
    const { hash: _, ...user } = found;
    return startSession(user);
  });

  app.get('/api/auth/me', { preHandler: requireUser }, async (req) => ({ user: req.user }));
  app.post('/api/auth/logout', { preHandler: requireUser }, async (req, reply) => {
    await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(tokenOf(req)!)]);
    return reply.code(204).send();
  });
}
