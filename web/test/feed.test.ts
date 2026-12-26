import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { Feed, retryIn } from '../src/feed.ts';
import { ago } from '../src/format.ts';

test('phones wait longer each time, and not all the same time', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 50].map((tries) => retryIn(tries, 0.5)), [1000, 2000, 4000, 8000, 10_000, 10_000]);
  assert.deepEqual([retryIn(0, 0), retryIn(0, 1)], [500, 1500]);
  assert.ok(new Set(Array.from({ length: 100 }, () => retryIn(3))).size > 90);
});

test('without internet the app opens on the match it saved, and says how old it is', async () => {
  const store = new Map<string, string>(), saved = { match: { run: 3, innings: [] }, intro: null, lastWrap: null, balls: [], updatedAt: 1000 };
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) }, window: { setTimeout: () => 0 } });
  mock.method(globalThis, 'fetch', async () => { throw new TypeError('no internet'); });
  const first = new Feed();
  await first.load();
  assert.equal(first.state.status, 'error');   // nothing has been saved yet
  store.set('match-1', JSON.stringify(saved));
  const again = new Feed();
  await again.load();
  assert.deepEqual([again.state.status, again.state.match, again.state.updatedAt], ['offline', saved.match, 1000]);
  assert.equal(JSON.parse(store.get('match-1')!).updatedAt, 1000);   // still the old time
  mock.restoreAll();
});

test('ago', () => assert.deepEqual([0, 1000, 59_000, 61_000, 7_200_000, 200_000_000].map(ago), ['0 seconds', '1 second', '59 seconds', '1 minute', '2 hours', '2 days']));
