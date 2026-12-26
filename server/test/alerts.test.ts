import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { alertFor, realService, sendAlerts } from '../src/alerts.ts';
import { buildApp } from '../src/app.ts';
import type { SavedBall } from '../src/balls.ts';
import { noBus } from '../src/bus.ts';
import { pool } from '../src/db.ts';
import { Hub } from '../src/hub.ts';
import { migrate } from '../src/migrate.ts';

const ID = 'alerts-test', app = buildApp({ hubs: new Map([[ID, new Hub(ID, noBus, () => {})]]) });
const phone = (n: number) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/alerts-test-${n}`, keys: { p256dh: 'BPk-_x', auth: 'a1' } });
const clear = () => pool.query("DELETE FROM alerts WHERE match_id = $1 OR endpoint LIKE '%alerts-test-%'", [ID]);
const turnOn = (body: object) => app.inject({ method: 'POST', url: `/api/matches/${ID}/alerts`, payload: body });
const count = async () => (await pool.query('SELECT 1 FROM alerts WHERE match_id = $1', [ID])).rowCount;
const wicket = { playerOut: 'K. Rao', wicket: 'bowled', battingTeam: 'Indore Falcons', totalRuns: 127, totalWickets: 3, over: 12, ball: 4, commentary: 'Through the gate!' } as SavedBall;
before(async () => { await migrate(); await pool.query("INSERT INTO matches (id, name, team_a, team_b) VALUES ($1, 't', 'A', 'B') ON CONFLICT DO NOTHING", [ID]); });
beforeEach(clear);
after(async () => { await clear(); await pool.query('DELETE FROM matches WHERE id = $1', [ID]); await app.close(); await pool.end(); });

test('an alert says who is out, the score and the commentary', () => {
  assert.deepEqual(alertFor(wicket), { title: 'Wicket! K. Rao bowled', body: 'Indore Falcons 127/3 (11.4). Through the gate!' });
});

test('alerts are on for an hour, and opening the app again starts the hour again', async () => {
  const res = await turnOn(phone(1)), left = Date.parse(res.json().until) - Date.now();
  assert.equal(res.statusCode, 201);
  assert.ok(left > 59 * 60_000 && left < 61 * 60_000);
  await pool.query("UPDATE alerts SET until = now() + interval '1 minute' WHERE match_id = $1", [ID]);
  assert.ok(Date.parse((await turnOn(phone(1))).json().until) - Date.now() > 59 * 60_000);
  assert.equal(await count(), 1);
});

test('only real push services are accepted, so nobody can point our server at another address', async () => {
  for (const good of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-pn1p.notify.windows.com/w/?token=x']) assert.ok(realService(good), good);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://fcm.googleapis.com.evil.example/x', 'https://evil.example/fcm.googleapis.com', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x', 'https://169.254.169.254/', 'nonsense']) assert.ok(!realService(bad), bad);
  assert.equal((await turnOn({ ...phone(1), endpoint: 'https://localhost:3000/api' })).statusCode, 400);
  assert.equal((await turnOn({ endpoint: phone(1).endpoint })).statusCode, 400);
  assert.equal(await count(), 0);
});

test('a wicket goes to every phone that is on, and phones that are gone are forgotten', async () => {
  for (const n of [1, 2, 3, 4]) await turnOn(phone(n));
  await pool.query("UPDATE alerts SET until = now() - interval '1 second' WHERE endpoint = $1", [phone(4).endpoint]);
  const got: string[] = [], errors: string[] = [];
  const sent = await sendAlerts(ID, wicket, (err) => errors.push(String(err)), async ({ endpoint }, text) => {
    if (endpoint.endsWith('2')) throw Object.assign(new Error('gone'), { statusCode: 410 });
    if (endpoint.endsWith('3')) throw Object.assign(new Error('busy'), { statusCode: 500 });
    got.push(endpoint, JSON.parse(text).title);
  });
  assert.deepEqual([sent, got], [1, [phone(1).endpoint, 'Wicket! K. Rao bowled']]);
  assert.equal(await count(), 2);   // 2 is gone and 4 has ended. 3 only had a problem this time
  assert.equal(errors.length, 1);
  assert.ok(!errors[0]!.includes('https://'));
});

test('alerts can be turned off', async () => {
  await turnOn(phone(1));
  assert.equal((await app.inject({ method: 'POST', url: '/api/alerts/off', payload: { endpoint: phone(1).endpoint } })).statusCode, 204);
  assert.equal(await count(), 0);
});

test('our key is made once, and the private half is never sent', async () => {
  const one = (await app.inject('/api/alerts/key')).json(), { rows } = await pool.query('SELECT public_key, private_key FROM alert_keys');
  assert.deepEqual([one, rows.length], [{ key: rows[0].public_key }, 1]);
});

test('no table can be read through Supabase\'s own web API', async () => {
  assert.deepEqual((await pool.query('SELECT relname FROM pg_class WHERE relkind = \'r\' AND relnamespace = current_schema()::regnamespace AND NOT relrowsecurity')).rows, []);
});
