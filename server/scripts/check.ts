/**
 * Checks every address in the problem statement on a running app, the way a judge would.
 *   npm run check -w server -- https://your-app.example
 * It makes one new fan account each time.
 */
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';

const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
let failed = 0, token = '';
const check = (name: string, ok: boolean, seen?: unknown) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok ? '' : `  got ${JSON.stringify(seen)?.slice(0, 300)}`}`);
};
async function call(method: string, path: string, body?: object, auth = token) {
  const res = await fetch(base + path, { method, headers: { ...(body && { 'content-type': 'application/json' }), ...(auth && { authorization: `Bearer ${auth}` }) }, body: body && JSON.stringify(body) });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* a page, not JSON */ }
  return { status: res.status, json, text };
}
/** Collects the balls one fan gets over WebSocket for some seconds. */
async function listen(since: number | null, seconds: number) {
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?matchId=demo${since === null ? '' : `&since=${since}`}`);
  const seqs: number[] = [];
  ws.on('message', (data) => { const m = JSON.parse(String(data)); if (m.type === 'ball') seqs.push(m.seq); });
  ws.on('error', () => {});
  await sleep(seconds * 1000);
  ws.close();
  return seqs;
}
const inOrder = (seqs: number[]) => seqs.length > 0 && seqs.every((s, i) => i === 0 || s === seqs[i - 1]! + 1);

const health = await call('GET', '/api/health');
check('health', health.status === 200 && health.json?.status === 'ok', health.text);
const page = await call('GET', '/');
check('the web app opens', page.status === 200 && /<script type="module"/.test(page.text), page.text);

const email = `check-${randomBytes(5).toString('hex')}@check.example`, password = randomBytes(12).toString('hex');
const up = await call('POST', '/api/auth/signup', { email, password, name: 'Link check' });
check('sign up gives a token and a fan', up.status < 300 && !!up.json?.token && up.json?.user?.role === 'fan', up.json?.error ?? up.status);
const log = await call('POST', '/api/auth/login', { email, password });
check('sign in gives a token', log.status === 200 && !!log.json?.token, log.json?.error ?? log.status);

const matches = await call('GET', '/api/matches');
check('the demo match is listed', JSON.stringify(matches.json).includes('"demo"'), matches.text);

const first = await listen(null, 8);
check('live balls, at least one every 3 seconds, in order', first.length >= 2 && inOrder(first), first);
const from = Math.max(0, (first[0] ?? 1) - 20);   // a new database has fewer balls than that
const again = await listen(from, 6);
check('a reconnect replays every missed ball in order, with no gap', again[0] === from + 1 && inOrder(again) && again.at(-1)! >= first.at(-1)!, again);
const balls = await call('GET', `/api/matches/demo/balls?since=${from}`);
const list: any[] = balls.json?.balls ?? [];
check('balls since a seq', list[0]?.seq === from + 1 && inOrder(list.map((b) => b.seq)), balls.text);
check('every ball has a line of commentary', list.length > 0 && list.every((b) => typeof b.commentary === 'string' && b.commentary.length > 0), list.find((b) => !b.commentary));

token = '';
check('predictions need sign in', (await call('POST', '/api/matches/demo/predictions', { innings: 1, over: 1, bucket: '0-5' })).status === 401);
token = log.json?.token ?? '';
const mine = await call('GET', '/api/matches/demo');
let made: Awaited<ReturnType<typeof call>> | null = null;
// Only the next over is open, so try each one.
for (let innings = 1; innings <= 2 && made?.status !== 201; innings++) for (let over = 1; over <= 20 && made?.status !== 201; over++) made = await call('POST', '/api/matches/demo/predictions', { innings, over, bucket: '6-10' });
check('predict the next over', made?.status === 201, made?.text ?? mine.status);
check('a wrong bucket is refused', (await call('POST', '/api/matches/demo/predictions', { innings: 1, over: 1, bucket: '7-9' })).status === 400);
const ranks = await call('GET', '/api/matches/demo/leaderboard');
check('leaderboard', ranks.status === 200 && Array.isArray(ranks.json?.leaderboard), ranks.text);

const abuse = await call('POST', '/api/matches/demo/chat', { text: 'you are a bloody idiot, fuck off' });
check('abuse in chat is refused with 422', abuse.status === 422, abuse.text);
const said = await call('POST', '/api/matches/demo/chat', { text: 'What a match!' });
check('a normal chat message goes through', said.status === 201, said.text);
const many = [];
for (let i = 0; i < 5; i++) many.push((await call('POST', '/api/matches/demo/chat', { text: `Good over ${i}` })).status);
check('more than 5 messages in 10 seconds are refused', many.includes(429), many);

const asked = await call('POST', '/api/matches/demo/ask', { question: 'What is the score?' });
check('Ask the match answers', asked.status === 200 && typeof asked.json?.answer === 'string', asked.text);
check('only an admin can simulate', (await call('POST', '/api/matches/demo/simulate', {})).status === 403);

console.log(failed ? `\n${failed} failed` : '\nEverything works.');
process.exit(failed ? 1 : 0);
