/**
 * Pretends to be many fans watching one match, and checks that each gets every ball in time.
 *   npm run fans -w server -- https://your-app.example 50 30      (address, fans, seconds)
 * Give several addresses with commas to spread fans over several servers.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';

const [addresses = 'http://localhost:3000', count = '50', seconds = '30'] = process.argv.slice(2);
const urls = addresses.split(',').map((a) => a.replace(/^http/, 'ws').replace(/\/$/, ''));

const delays: number[] = [];                                  // from the server saving a ball to a fan having it
const arrivals = new Map<number, { first: number; last: number; fans: number }>();
let wrong = 0, drops = 0, stopping = false;

function watch(index: number) {
  let last: number | null = null, attempt = 0;
  const connect = () => {
    if (stopping) return;
    const url = urls[(index + attempt) % urls.length]!;
    const ws = new WebSocket(`${url}/ws?matchId=demo${last === null ? '' : `&since=${last}`}`);
    let openedAt = Infinity;
    ws.on('open', () => { openedAt = Date.now(); });
    ws.on('message', (data) => {
      const now = Date.now(), ball = JSON.parse(String(data)) as { type: string; seq: number; at: string };
      if (ball.type !== 'ball') return;
      if (last !== null && ball.seq !== last + 1) wrong++;    // missing, repeated or out of order
      last = ball.seq;
      if (Date.parse(ball.at) < openedAt) return;             // a replayed ball, so its age says nothing about speed
      delays.push(now - Date.parse(ball.at));
      const seen = arrivals.get(ball.seq) ?? { first: now, last: now, fans: 0 };
      arrivals.set(ball.seq, { first: seen.first, last: now, fans: seen.fans + 1 });
    });
    ws.on('error', () => {});
    ws.on('close', () => {
      if (stopping) return;
      drops++;
      attempt++;
      setTimeout(connect, Math.random() * 500);
    });
  };
  connect();
  return () => last;
}

const fans = Array.from({ length: Number(count) }, (_, i) => watch(i));
await sleep(Number(seconds) * 1000);
stopping = true;
const ends = fans.map((last) => last() ?? 0);
delays.sort((a, b) => a - b);
const at = (share: number) => delays[Math.min(delays.length - 1, Math.floor(delays.length * share))];
console.log({
  fans: fans.length,
  balls: arrivals.size,
  delivered: delays.length,
  missingOrOutOfOrder: wrong,
  fansBehindAtTheEnd: ends.filter((e) => e < Math.max(...ends) - 1).length,
  reconnects: drops,
  delayMs: { middle: at(0.5), p99: at(0.99), slowest: at(1) },   // needs this computer's clock to match the server's
  slowestGapBetweenFirstAndLastFanMs: Math.max(...[...arrivals.values()].map((a) => a.last - a.first)),   // does not depend on clocks
});
process.exit(wrong || !delays.length ? 1 : 0);
