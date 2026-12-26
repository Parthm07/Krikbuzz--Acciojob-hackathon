import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retryIn } from '../src/feed.ts';

test('phones wait longer each time, and not all the same time', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 50].map((tries) => retryIn(tries, 0.5)), [1000, 2000, 4000, 8000, 10_000, 10_000]);
  assert.deepEqual([retryIn(0, 0), retryIn(0, 1)], [500, 1500]);
  assert.ok(new Set(Array.from({ length: 100 }, () => retryIn(3))).size > 90);
});
