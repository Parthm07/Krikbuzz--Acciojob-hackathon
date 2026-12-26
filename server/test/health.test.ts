import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { databaseAway, pool } from '../src/db.ts';

test('GET /api/health matches the contract', async () => {
  const app = buildApp();
  const res = await app.inject('/api/health');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { status: 'ok' });
  await app.close();
});

test('a database that is away gives a 503 to try again, and a mistake of ours does not', async () => {
  const app = buildApp();
  const errors = { refused: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }), slow: new Error('Query read timeout'), full: Object.assign(new Error('too many'), { code: '53300' }), bug: new TypeError('x is undefined'), query: Object.assign(new Error('syntax'), { code: '42601' }) };
  for (const [name, err] of Object.entries(errors)) app.get(`/${name}`, async () => { throw err; });
  for (const name of ['refused', 'slow', 'full']) {
    const res = await app.inject(`/${name}`);
    assert.deepEqual([res.statusCode, res.headers['retry-after']], [503, '3'], name);
    assert.match(res.json().error, /try again/);
  }
  for (const name of ['bug', 'query']) assert.equal((await app.inject(`/${name}`)).statusCode, 500, name);
  await app.close();
});

test('a query the database never answers is given up', async () => {
  const started = Date.now();
  await assert.rejects(pool.query('SELECT pg_sleep(14)'), (err: Error) => databaseAway(err));
  assert.ok(Date.now() - started < 12_000);
  assert.equal((await pool.query('SELECT 1 AS one')).rows[0].one, 1);   // the next one gets a fresh connection
  await pool.end();
});

test('browsers keep the built files, but always check the page itself', { skip: !existsSync(new URL('../../web/dist/index.html', import.meta.url)) }, async () => {
  const app = buildApp(), page = await app.inject('/'), file = /\/assets\/[^"]+\.js/.exec(page.body)![0];
  assert.equal(page.headers['cache-control'], 'no-cache');
  assert.equal((await app.inject(file)).headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal((await app.inject('/assets/old.js')).statusCode, 404);
  await app.close();
});
