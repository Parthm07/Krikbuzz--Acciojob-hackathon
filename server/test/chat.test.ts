import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { AiUnavailable, type Ask } from '../src/ai/llm.ts';
import { buildApp } from '../src/app.ts';
import { noBus, redisBus, type Bus } from '../src/bus.ts';
import { tidy, type ChatMessage } from '../src/chat.ts';
import { pool } from '../src/db.ts';
import { Hub } from '../src/hub.ts';
import { migrate } from '../src/migrate.ts';
import { attachWebSockets } from '../src/ws.ts';

const ID = 'chat-test', fail = (err: unknown) => { throw err; };
const clear = () => pool.query('DELETE FROM chat_messages WHERE match_id = $1', [ID]);
const clearUsers = () => pool.query("DELETE FROM users WHERE email LIKE '%@chat-test.example'");
/** Blocks messages with the word "rubbish", and counts how often it is asked. */
const ai = Object.assign((async ({ user }) => { ai.calls++; return user.includes('rubbish') ? { allowed: false, reason: 'insult' } : { allowed: true, reason: 'none' }; }) as Ask, { calls: 0 });

async function server(bus: Bus = noBus, ask: Ask = ai) {
  const hub = new Hub(ID, bus, fail), hubs = new Map([[ID, hub]]), app = buildApp({ hubs, ask });
  await hub.start();
  const sockets = attachWebSockets(app.server, hubs, fail);
  await app.listen({ port: 0, host: '127.0.0.1' });
  const host = `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  return {
    say: async (who: string | null, text: unknown, id = ID) => {
      const res = await fetch(`http://${host}/api/matches/${id}/chat`, { method: 'POST', headers: { 'content-type': 'application/json', ...(who && { authorization: `Bearer ${tokens[who]}` }) }, body: JSON.stringify({ text }) });
      return { status: res.status, ...await res.json() as { message: ChatMessage; error?: string; reason?: string } };
    },
    history: async () => (await (await fetch(`http://${host}/api/matches/${ID}/chat`)).json() as { messages: ChatMessage[] }).messages,
    listen: async () => {
      const heard: ChatMessage[] = [], ws = new WebSocket(`ws://${host}/ws?matchId=${ID}`);
      ws.on('message', (d) => heard.push(JSON.parse(String(d)) as ChatMessage));
      await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
      await until(() => hub.watched());
      return heard;
    },
    close: async () => { hub.stop(); sockets.close(); await app.close(); bus.close(); },
  };
}
async function until(done: () => boolean, ms = 10_000) {
  const end = Date.now() + ms;
  while (!done()) { if (Date.now() > end) throw new Error('Timed out'); await sleep(5); }
}
const tokens: Record<string, string> = {};
before(async () => {
  await migrate();
  await clearUsers();
  await pool.query("INSERT INTO matches (id, name, team_a, team_b) VALUES ($1, 't', 'A', 'B') ON CONFLICT DO NOTHING", [ID]);
  const app = buildApp();
  for (const name of ['asha', 'ravi', 'meera', 'kiran', 'dev']) tokens[name] = (await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: `${name}@chat-test.example`, password: 'a long password', name } })).json().token;
  const rude = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: 'rude@chat-test.example', password: 'a long password', name: 'F.u.c.k you' } });
  assert.equal(rude.statusCode, 400);   // everyone would see the name beside each message
  await app.close();
});
beforeEach(clear);
after(async () => { await clear(); await clearUsers(); await pool.query('DELETE FROM matches WHERE id = $1', [ID]); await pool.end(); });

test('contract: a message is checked, saved and sent to everyone at once', async () => {
  const s = await server(), a = await s.listen(), b = await s.listen();
  const { status, message } = await s.say('asha', '  What a\n shot! 🔥 ');
  assert.equal(status, 201);
  assert.deepEqual([message.type, message.name, message.text], ['chat', 'asha', 'What a shot! 🔥']);
  await until(() => a.length > 0 && b.length > 0);
  assert.deepEqual([a, b], [[message], [message]]);
  assert.ok(Date.now() - Date.parse(message.at) < 1000);
  await s.say('ravi', 'Yes!');
  assert.deepEqual((await s.history()).map((m) => [m.name, m.text]), [['asha', 'What a shot! 🔥'], ['ravi', 'Yes!']]);
  assert.ok(!JSON.stringify(await s.history()).includes('@'));   // no emails
  await s.close();
});

test('contract: abuse gets 422, and nobody sees it', async () => {
  const s = await server(), heard = await s.listen();
  assert.deepEqual(await s.say('ravi', 'you are rubbish'), { status: 422, error: 'This breaks the chat rules.', reason: 'insult' });
  const { calls } = ai;
  assert.equal((await s.say('ravi', 'f u c k off')).status, 422);
  assert.equal(ai.calls, calls);   // clear abuse needs no AI
  await s.say('ravi', 'Well bowled');
  await until(() => heard.length > 0);
  assert.deepEqual([heard, await s.history()].map((all) => all.map((m) => m.text)), [['Well bowled'], ['Well bowled']]);
  await s.close();
});

test('only signed in fans can send, and only a real message to a real match', async () => {
  const s = await server();
  assert.equal((await s.say(null, 'hello')).status, 401);
  assert.equal((await s.say('meera', 'hello', 'nope')).status, 404);
  for (const bad of ['', '   ', '\u200b\u2060', 'x'.repeat(501), undefined]) assert.equal((await s.say('meera', bad)).status, 400, JSON.stringify(bad));
  assert.deepEqual(await s.history(), []);
  await s.close();
});

test('five messages in ten seconds, also when sent together or to different servers', async () => {
  const [a, b] = [await server(), await server()];
  const together = await Promise.all(Array.from({ length: 9 }, (_, i) => a.say('kiran', `message ${i}`)));
  assert.deepEqual(together.map((x) => x.status).sort(), [201, 201, 201, 201, 201, 429, 429, 429, 429]);
  assert.equal((await b.say('kiran', 'through another server')).status, 429);
  assert.equal((await b.say('dev', 'someone else can still talk')).status, 201);
  await pool.query("UPDATE chat_messages SET created_at = created_at - interval '10 seconds' WHERE match_id = $1", [ID]);
  assert.equal((await b.say('kiran', 'ten seconds later')).status, 201);
  assert.equal((await a.history()).length, 7);
  await a.close(); await b.close();
});

test('chat keeps working when no AI can be reached', async () => {
  const s = await server(noBus, async () => { throw new AiUnavailable(); });
  assert.equal((await s.say('dev', 'Kya shot maara yaar')).status, 201);
  assert.equal((await s.say('dev', 'tu chutiya hai')).status, 422);
  await s.close();
});

test('fans on two servers talk through Redis, and hear each message once', { skip: !process.env.REDIS_URL }, async () => {
  const buses = [redisBus(process.env.REDIS_URL!, fail), redisBus(process.env.REDIS_URL!, fail)] as const;
  const a = await server(buses[0]), b = await server(buses[1]);
  await until(() => buses.every((x) => x.ready()));
  await sleep(200);
  const onA = await a.listen(), onB = await b.listen();
  await a.say('meera', 'hello from a');
  await b.say('asha', 'hello from b');
  await until(() => onA.length >= 2 && onB.length >= 2);
  await sleep(200);
  for (const heard of [onA, onB]) assert.deepEqual(heard.map((m) => m.text), ['hello from a', 'hello from b']);
  await a.close(); await b.close();
});

test('tidy keeps joined emojis and Hindi letters whole', () => {
  for (const text of ['👨‍👩‍👧 क्‍ष', '🇮🇳❤️']) assert.equal(tidy(text), text);
  assert.equal(tidy('a\u202eb\u0000\n\n c'), 'ab c');
});
