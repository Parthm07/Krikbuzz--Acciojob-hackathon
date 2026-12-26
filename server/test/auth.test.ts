import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { noBus } from '../src/bus.ts';
import { pool } from '../src/db.ts';
import { Hub } from '../src/hub.ts';
import { migrate } from '../src/migrate.ts';

const asked: number[] = [];
const hubs = new Map([['demo', new Hub('demo', noBus, () => {})]]);
const app = buildApp({ hubs, bowlNow: (_, balls) => { asked.push(balls); return true; } });
const clear = () => pool.query("DELETE FROM users WHERE email LIKE '%@auth-test.example'");
before(async () => { await migrate(); await clear(); });
after(async () => { await clear(); await app.close(); await pool.end(); });

const password = 'a long password';
const call = (method: 'GET' | 'POST', url: string, payload?: object, token?: string, ip = '10.0.0.1') =>
  app.inject({ method, url, ...(payload && { payload }), remoteAddress: ip, headers: token ? { authorization: `Bearer ${token}` } : {} });
const signup = (name: string, more: object = {}) => call('POST', '/api/auth/signup', { email: `${name}@auth-test.example`, password, name, ...more });
const login = (name: string, pass = password, ip?: string) => call('POST', '/api/auth/login', { email: `${name}@auth-test.example`, password: pass }, undefined, ip);
const simulate = (token?: string, payload?: object, id = 'demo') => call('POST', `/api/matches/${id}/simulate`, payload, token);

test('contract: sign up and log in give a token and the user', async () => {
  const made = await signup('ravi');
  assert.equal(made.statusCode, 201);
  const { token, user } = made.json();
  assert.deepEqual({ ...user, id: 0 }, { id: 0, email: 'ravi@auth-test.example', name: 'ravi', role: 'fan' });
  assert.deepEqual((await call('GET', '/api/auth/me', undefined, token)).json(), { user });

  const again = await call('POST', '/api/auth/login', { email: ' RAVI@auth-test.example ', password });   // any letter case
  assert.equal(again.statusCode, 200);
  assert.deepEqual(again.json().user, user);
  assert.notEqual(again.json().token, token);
});

test('neither the password nor the token is saved', async () => {
  const { token, user } = (await signup('secret')).json();
  const { rows: [u] } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [user.id]);
  const { rows: [s] } = await pool.query("SELECT encode(token_hash, 'escape') AS hash FROM sessions WHERE user_id = $1", [user.id]);
  assert.match(u.password_hash, /^argon2id\$/);
  assert.ok(!u.password_hash.includes(password) && !s.hash.includes(token));
});

test('messy emails work, and nothing typed breaks the server', async () => {
  const odd = 'P@ss "wörd" 😀 \' --';
  const made = await call('POST', '/api/auth/signup', { email: '  Messy+Tag@Auth-Test.example\u200b ', password: odd, name: '<b>Mia</b>' });
  assert.equal(made.statusCode, 201);
  assert.equal(made.json().user.email, 'messy+tag@auth-test.example');
  for (const email of ['messy+tag@auth-test.example', 'MESSY+tag@auth-test.example\0']) assert.equal((await call('POST', '/api/auth/login', { email, password: odd })).statusCode, 200);
  assert.equal((await call('POST', '/api/auth/login', { email: "' OR 1=1 --", password: "' OR '1'='1" })).statusCode, 401);
  for (const email of ['\0', { $gt: '' }, ['a@b.co', 'c@d.co'], null]) assert.equal((await call('POST', '/api/auth/signup', { email, password: odd, name: 'x' })).statusCode, 400);
});

test('five taps on Create account make one account', async () => {
  const codes = (await Promise.all([1, 2, 3, 4, 5].map(() => signup('taps')))).map((r) => r.statusCode).sort();
  assert.deepEqual(codes, [201, 409, 409, 409, 409]);
});

test('every answer has the security headers, and no other site may read it', async () => {
  for (const url of ['/', '/api/health', '/nothing-here']) {
    const { headers } = await app.inject({ url, headers: { origin: 'https://evil.example' } });
    assert.match(String(headers['content-security-policy']), /default-src 'self'.*frame-ancestors 'none'/);
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(headers['access-control-allow-origin'], undefined);
  }
});

test('one email is one account, even when two arrive together', async () => {
  const codes = (await Promise.all([signup('twin'), signup('twin'), signup('twin', { email: 'TWIN@auth-test.example' })])).map((r) => r.statusCode).sort();
  assert.deepEqual(codes, [201, 409, 409]);
});

test('bad sign ups are refused in plain words', async () => {
  for (const [more, says] of [[{ email: 'nope' }, /email/], [{ password: 'short' }, /8/], [{ name: '  ' }, /name/], [{ name: 'x'.repeat(41) }, /name/], [{ password: 'x'.repeat(129) }, /128/], [{ password: undefined }, /password/], [{ email: { a: 1 } }, /email/]] as const) {
    const res = await signup('bad', more);
    assert.equal(res.statusCode, 400);
    assert.match(res.json().error, says);
  }
});

test('a wrong password and an unknown email look the same', async () => {
  await signup('asha');
  const wrong = await login('asha', 'not the password'), unknown = await login('nobody');
  assert.equal(wrong.statusCode, 401);
  assert.equal(unknown.statusCode, 401);
  assert.equal(wrong.body, unknown.body);
});

test('guessing a password is stopped, but only for the one who guesses', async () => {
  await signup('target');
  for (let i = 0; i < 10; i++) assert.equal((await login('target', `guess ${i}`, '10.0.0.66')).statusCode, 401);
  assert.equal((await login('target', password, '10.0.0.66')).statusCode, 429);
  assert.equal((await login('target')).statusCode, 200);
  for (let i = 0; i < 12; i++) assert.equal((await login('target')).statusCode, 200);   // the right password never uses up tries
});

test('missing, made up, expired and signed out tokens are refused', async () => {
  const { token, user } = (await signup('leaver')).json();
  for (const bad of [undefined, 'made-up', `${token}x`]) assert.equal((await call('GET', '/api/auth/me', undefined, bad)).statusCode, 401);
  assert.equal((await call('POST', '/api/auth/logout', undefined, token)).statusCode, 204);
  assert.equal((await call('GET', '/api/auth/me', undefined, token)).statusCode, 401);
  const next = (await login('leaver')).json().token;
  await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1", [user.id]);
  assert.equal((await call('GET', '/api/auth/me', undefined, next)).statusCode, 401);
});

test('contract: only an admin can simulate, and nobody can make themselves one', async () => {
  const { token, user } = (await signup('boss', { role: 'admin' })).json();
  assert.equal(user.role, 'fan');
  assert.equal((await simulate()).statusCode, 401);
  assert.equal((await simulate(token)).statusCode, 403);
  assert.deepEqual(asked, []);

  await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [user.id]);   // works at once, with the same token
  assert.equal((await simulate(token)).statusCode, 200);
  assert.deepEqual((await simulate(token, { balls: 6 })).json(), { simulating: true, balls: 6 });
  assert.deepEqual(asked, [1, 6]);
  assert.equal((await simulate(token, { balls: 1000 })).statusCode, 400);
  assert.equal((await simulate(token, {}, 'nope')).statusCode, 404);

  await pool.query("UPDATE users SET role = 'fan' WHERE id = $1", [user.id]);
  assert.equal((await simulate(token)).statusCode, 403);
});
