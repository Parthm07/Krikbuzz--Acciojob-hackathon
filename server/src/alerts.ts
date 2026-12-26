import type { FastifyInstance } from 'fastify';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import type { SavedBall } from './balls.ts';
import { pool } from './db.ts';
import type { Hub } from './hub.ts';
import { addressOf, limiter } from './limit.ts';

/** Wicket alerts reach a phone even when the app is closed. The browser's maker delivers them: Google, Apple, Mozilla or Microsoft. */
const LASTS = '1 hour';        // after the app was last open. The demo never ends, so without this one tap would mean alerts for ever
const AT_ONCE = 50;            // alerts on their way at the same moment
const SECONDS_TO_LIVE = 60;    // a phone that was off does not get old wickets

interface Phone { endpoint: string; keys: { p256dh: string; auth: string } }
export interface Alert { title: string; body: string }
type Send = (phone: Phone, text: string) => Promise<unknown>;

/** We send a request to every address we are given, so only the real push services are accepted. */
const SERVICES = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[\w-]+\.push\.apple\.com|[\w-]+\.notify\.windows\.com)$/;
export function realService(endpoint: string): boolean {
  const url = URL.parse(endpoint);
  return url?.protocol === 'https:' && !url.port && !url.username && SERVICES.test(url.hostname);
}

let keys: Promise<{ publicKey: string; privateKey: string }> | undefined;
/** Servers that start together all end up with the pair that was saved first. */
const ourKeys = () => {
  keys ??= (async () => {
    const made = generateVAPIDKeys();
    await pool.query('INSERT INTO alert_keys (public_key, private_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [made.publicKey, made.privateKey]);
    return (await pool.query<{ publicKey: string; privateKey: string }>('SELECT public_key AS "publicKey", private_key AS "privateKey" FROM alert_keys')).rows[0]!;
  })();
  keys.catch(() => { keys = undefined; });   // try again next time
  return keys;
};

const push: Send = async (phone, text) => sendNotification(phone, text, {
  TTL: SECONDS_TO_LIVE, urgency: 'high', timeout: 10_000,
  vapidDetails: { subject: process.env.RENDER_EXTERNAL_URL ?? 'https://example.com', ...await ourKeys() },
});

export const alertFor = (b: SavedBall): Alert => ({
  title: `Wicket! ${b.playerOut} ${b.wicket}`,
  body: `${b.battingTeam} ${b.totalRuns}/${b.totalWickets} (${b.over - 1}.${b.ball}). ${b.commentary}`,
});

/** Called by the one server that bowls, after the ball has gone out, so each wicket is sent once and never delays the match. */
export async function sendAlerts(matchId: string, ball: SavedBall, onError: (err: unknown) => void, send: Send = push): Promise<number> {
  await pool.query('DELETE FROM alerts WHERE until < now()');
  const { rows } = await pool.query<{ endpoint: string; p256dh: string; auth: string }>('SELECT endpoint, p256dh, auth FROM alerts WHERE match_id = $1', [matchId]);
  const text = JSON.stringify(alertFor(ball)), gone: string[] = [];
  let sent = 0;
  for (let i = 0; i < rows.length; i += AT_ONCE) {
    await Promise.all(rows.slice(i, i + AT_ONCE).map(async ({ endpoint, ...phone }) => {
      try { await send({ endpoint, keys: phone }, text); sent++; } catch (err) {
        const { statusCode } = err as { statusCode?: number };
        if (statusCode === 404 || statusCode === 410) gone.push(endpoint);   // the fan has turned alerts off in the browser
        else onError(new Error(`An alert was not delivered: ${statusCode ?? (err as Error).message}`));   // without the address, which is private
      }
    }));
  }
  if (gone.length) await pool.query('DELETE FROM alerts WHERE endpoint = ANY($1)', [gone]);
  return sent;
}

/** Open to everyone, signed in or not. */
export async function alertRoutes(app: FastifyInstance, { hubs }: { hubs: Map<string, Hub> }) {
  const mayChange = limiter(30, 60_000);
  const text = { type: 'string', minLength: 1, maxLength: 200, pattern: '^[\\w-]+=*$' };
  const endpoint = { type: 'string', maxLength: 1000, pattern: '^[!-~]+$' };   // an address has no spaces or invisible characters

  app.get('/api/alerts/key', async () => ({ key: (await ourKeys()).publicKey }));

  /** Turns alerts on. The app repeats this each time it is opened, which starts the hour again. */
  app.post<{ Params: { id: string }; Body: Phone }>('/api/matches/:id/alerts', {
    schema: { body: { type: 'object', required: ['endpoint', 'keys'], properties: { endpoint, keys: { type: 'object', required: ['p256dh', 'auth'], properties: { p256dh: text, auth: text } } } } },
  }, async (req, reply) => {
    const { id } = req.params, { endpoint, keys: { p256dh, auth } } = req.body;
    if (!hubs.has(id)) return reply.code(404).send({ error: 'Match not found' });
    if (!mayChange(addressOf(req))) return reply.code(429).send({ error: 'Please wait a minute and try again.' });
    if (!realService(endpoint)) return reply.code(400).send({ error: 'This browser cannot get alerts.' });
    const { rows } = await pool.query<{ until: Date }>(
      `INSERT INTO alerts (endpoint, match_id, p256dh, auth, until) VALUES ($1, $2, $3, $4, now() + interval '${LASTS}')
       ON CONFLICT (endpoint) DO UPDATE SET match_id = excluded.match_id, p256dh = excluded.p256dh, auth = excluded.auth, until = excluded.until RETURNING until`, [endpoint, id, p256dh, auth]);
    return reply.code(201).send({ until: rows[0]!.until.toISOString() });
  });

  /** Only the phone itself knows its endpoint, so nobody can turn off someone else's alerts. */
  app.post<{ Body: { endpoint: string } }>('/api/alerts/off', { schema: { body: { type: 'object', required: ['endpoint'], properties: { endpoint } } } }, async (req, reply) => {
    await pool.query('DELETE FROM alerts WHERE endpoint = $1', [req.body.endpoint]);
    return reply.code(204).send();
  });
}
