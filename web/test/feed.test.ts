import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { newMatch } from '../../server/src/scorer.ts';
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

test('a phone that was away too long loads the scorecard again, and one with no gap does not', async () => {
  const dot = (seq: number, run: number) => ({ type: 'ball', seq, run, innings: 1, over: 1, ball: 3, battingTeam: 'A', bowlingTeam: 'B', striker: 'x', nonStriker: 'y', bowler: 'z', runsBat: 0, extras: 0, extra: null, wicket: null, playerOut: null, review: null, detail: null, totalRuns: 0, totalWickets: 0, commentary: '', headline: '', intro: null, wrap: null, summary: null });
  const sockets: { onopen(): void; onmessage(e: object): void; onclose(): void }[] = [];
  class Socket { static OPEN = 1; readyState = 1; onopen() {} onmessage() {} onclose() {} constructor() { sockets.push(this); } send() {} close() {} }
  Object.assign(globalThis, { WebSocket: Socket, location: { protocol: 'http:', host: 'x' }, document: { visibilityState: 'visible' }, window: { setTimeout: () => 0 }, localStorage: { getItem: () => null, setItem: () => {} } });
  const loads = mock.method(globalThis, 'fetch', async () => Response.json({ scorecard: { firstSeq: 10, run: 1, innings: newMatch(1).innings, intro: null, lastWrap: null, recent: [dot(10, 1)] } }));
  const come = async (seq: number, run: number) => {
    const feed = new Feed();
    await feed.load();
    sockets.at(-1)!.onopen();
    sockets.at(-1)!.onclose();   // the connection drops
    feed.reconnect();
    sockets.at(-1)!.onopen();
    const before = loads.mock.callCount();
    sockets.at(-1)!.onmessage({ data: JSON.stringify(dot(seq, run)) });
    await new Promise((r) => setTimeout(r, 500));
    return { loaded: loads.mock.callCount() - before, newest: feed.state.balls[0]!.seq };
  };
  assert.deepEqual(await come(11, 1), { loaded: 0, newest: 11 });
  assert.deepEqual(await come(5000, 20), { loaded: 1, newest: 10 });   // 0 runs after 0 runs, so only the jump in seq gives it away
  mock.restoreAll();
});

test('ago', () => assert.deepEqual([0, 1000, 59_000, 61_000, 7_200_000, 200_000_000].map(ago), ['0 seconds', '1 second', '59 seconds', '1 minute', '2 hours', '2 days']));
