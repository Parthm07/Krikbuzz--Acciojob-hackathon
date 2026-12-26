import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lastSaid } from '../src/said.ts';

test('only the last 10 real messages go with a question', () => {
  const chat = Array.from({ length: 14 }, (_, i) => ({ id: i, mine: i % 2 === 0, text: `${i} ${'x'.repeat(400)}` }));
  const sent = lastSaid([...chat, { id: 20, text: 'Busy, try again.', failed: true }, { id: 21, text: 'Checking…', waiting: true }]);
  assert.deepEqual(sent.map((s) => s.text.split(' ')[0]), ['4', '5', '6', '7', '8', '9', '10', '11', '12', '13']);
  assert.deepEqual(sent.slice(0, 2).map((s) => s.from), ['fan', 'app']);
  assert.ok(sent.every((s) => s.text.length === 300));   // the server takes no more
});
