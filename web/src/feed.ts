import type { Style } from '../../server/src/ai/styles.ts';
import type { Intro } from '../../server/src/conditions.ts';
import type { ChatMessage } from '../../server/src/chat.ts';
import type { TableNews } from '../../server/src/predictions.ts';
import type { Summary, Wrap } from '../../server/src/wrap.ts';
import { savedMatch, saveMatch } from './saved.ts';
import { matchOver, newMatch, play, type Ball, type Match } from '../../server/src/scorer.ts';   // the same scoring rules as the server

export type LiveBall = Ball & { type: 'ball'; seq: number; at: string; commentary: string; headline: string; style: Style; intro: Intro | null; wrap: Wrap | null; summary: Summary | null };
export type Status = 'loading' | 'error' | 'live' | 'offline' | 'connecting' | 'syncing';
export interface State {
  status: Status;
  match: Match | null;
  intro: Intro | null;             // the ground, pitch, weather and toss of this match
  lastWrap: Wrap | null;           // how the match before this one ended, for someone who was not here
  balls: LiveBall[];               // of this match only, newest first
  arrived: 'live' | 'replay' | null;   // how the newest ball came, which decides its animation
  reviewing: boolean;              // a DRS decision is being held back for a moment
  marks: Record<number, string>;   // notes in the feed, shown above the ball with this seq
  away: [number, number][];        // the first and last seq of each time the phone was away
  missed: { balls: LiveBall[]; long: boolean } | null;   // what came back after the last disconnect
  news: TableNews | null;          // the newest leaderboard the server sent
  chat: ChatMessage[];             // oldest first
  updatedAt: number;
}

const ID = 'demo';
const BALL_MS = 2500;       // how often the server bowls
const REVIEW_MS = 1400;     // shorter than BALL_MS, so the next ball is never late
const COLLECT_MS = 400;     // missed balls all arrive at once. This is long enough to have them all
const SAVE_MS = 10_000;     // how often the match is saved on the phone, for opening it offline
const SILENT_MS = 10_000;   // no ball for this long means the connection is dead, even if it looks open
/* After a disconnect the server sends every missed ball at once, in order. Only the screen is paced:
   - fewer than 3 overs missed: they play back quickly, reaching live in about 15 seconds
   - 3 overs or more: the feed fills at once and a summary is shown
   New balls keep joining the queue, so to clear n balls in CATCH_UP ms each one gets this long: */
const CATCH_UP = 15_000, SLOWEST = 1500, SUMMARY_FROM = 18;   // 18 legal balls = 3 overs
const paceFor = (n: number) => Math.min(SLOWEST, CATCH_UP * BALL_MS / (n * BALL_MS + CATCH_UP));

/** How long to wait before connecting again. It doubles each time, and is random, so fans who were all cut off together do not all come back together. */
export const retryIn = (tries: number, random = Math.random()) => Math.min(10_000, 1000 * 2 ** tries) * (0.5 + random);

/** Keeps the live match on this phone. It loads the scorecard once, then applies each ball as it arrives. */
export class Feed {
  state: State = { status: 'loading', match: null, intro: null, lastWrap: null, balls: [], arrived: null, reviewing: false, marks: {}, away: [], missed: null, news: null, chat: [], updatedAt: 0 };
  #listeners = new Set<() => void>();
  #ws: WebSocket | null = null;
  #queue: LiveBall[] = [];
  #lastQueued = 0;
  #running = false;
  #session = 0;          // goes up on every disconnect, so work from an old connection stops
  #off = false;          // the fan turned the connection off
  #tries = 0;
  #heard = 0;
  #retry: number | undefined;
  #timer: number | undefined;
  #wake = () => {};
  #hurry = false;
  #stale = false;        // the match on screen is a saved one, from an earlier visit
  #savedAt = 0;

  subscribe = (listener: () => void) => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; };
  get = () => this.state;
  #set(change: Partial<State>) {
    this.state = { ...this.state, ...change };
    this.#listeners.forEach((l) => l());
  }

  start() {
    void this.load();
    this.#timer = window.setInterval(() => {
      if (this.#ws?.readyState === WebSocket.OPEN && Date.now() - this.#heard > SILENT_MS) this.#lost();
    }, 2000);
    window.addEventListener('offline', this.#lost);
    window.addEventListener('online', this.#online);
    document.addEventListener('visibilitychange', this.#tellLooking);
  }
  stop() {
    clearInterval(this.#timer);
    this.#close();
    window.removeEventListener('offline', this.#lost);
    window.removeEventListener('online', this.#online);
    document.removeEventListener('visibilitychange', this.#tellLooking);
  }

  /** The server asks AI for new commentary only while someone has the app on their screen. */
  #tellLooking = () => { if (document.visibilityState === 'hidden') this.#save(); if (this.#ws?.readyState === WebSocket.OPEN) this.#ws.send(document.visibilityState); };

  /** The scorecard as it is now. Live balls carry on from its seq, so none is missed in between. */
  load = async () => {
    this.#close();
    const session = this.#session;
    if (!this.state.match) this.#set({ status: 'loading' });
    try {
      const res = await fetch(`/api/matches/${ID}`, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(String(res.status));
      const { scorecard: s } = await res.json() as { scorecard: { firstSeq: number; run: number; innings: Match['innings']; intro: Intro | null; lastWrap: Wrap | null; recent: LiveBall[] } };
      if (session !== this.#session) return;
      this.#stale = false;
      this.#set({ match: { run: s.run, innings: s.innings }, intro: s.intro, lastWrap: s.lastWrap, balls: s.recent.reverse(), arrived: null, updatedAt: Date.now() });
      this.#connect(false);
      void this.#earlier(s.run, s.firstSeq);
    } catch {
      if (session !== this.#session) return;
      const saved = this.state.match ? {} : savedMatch();
      if (!saved) { this.#set({ status: 'error' }); return; }
      this.#stale = true;   // show the saved match, and keep trying
      this.#set({ ...saved, status: 'offline' });
      this.#retry = window.setTimeout(this.reconnect, retryIn(this.#tries++));
    }
  };

  /** The overs before the ones the page opened with, so their commentary can be read too. */
  async #earlier(run: number, firstSeq: number) {
    const oldest = this.state.balls.at(-1)?.seq ?? 0;
    if (oldest <= firstSeq) return;
    try {
      const res = await fetch(`/api/matches/${ID}/balls?since=${firstSeq - 1}`, { signal: AbortSignal.timeout(20_000) });
      const { balls } = await res.json() as { balls: LiveBall[] };
      const { state } = this;
      if (state.match?.run === run && state.balls.at(-1)?.seq === oldest) this.#set({ balls: [...state.balls, ...balls.filter((b) => b.run === run && b.seq < oldest).reverse()] });
    } catch { /* the live feed works without them */ }
  }

  /** Keeps the match on the phone. A saved copy is never saved again, so it always tells its true age. */
  #save() {
    if (this.#stale || !this.state.match) return;
    this.#savedAt = Date.now();
    saveMatch(this.state);
  }

  #connect(again: boolean) {
    const session = this.#session, since = this.state.balls[0]?.seq ?? 0;
    this.#queue = [];
    this.#lastQueued = since;
    const ws = this.#ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?matchId=${ID}&since=${since}`);
    ws.onopen = () => {
      this.#heard = Date.now();
      this.#tries = 0;
      this.#tellLooking();
      if (!again) { this.#set({ status: 'live' }); void this.#run(); return; }
      setTimeout(() => { if (session === this.#session) { this.#set({ status: 'syncing' }); void this.#run(); } }, COLLECT_MS);
    };
    ws.onmessage = (e) => {
      this.#heard = Date.now();
      const ball = JSON.parse(String(e.data)) as LiveBall | TableNews | ChatMessage;
      if (ball.type === 'leaderboard') { this.#set({ news: ball }); return; }
      if (ball.type === 'chat') { this.addChat([ball]); return; }
      if (ball.type !== 'ball' || ball.seq <= this.#lastQueued) return;   // never show a ball twice
      this.#lastQueued = ball.seq;
      this.#queue.push(ball);
      if (this.state.status === 'live') void this.#run();
    };
    ws.onclose = () => { if (session === this.#session) this.#lost(); };
  }

  /** The same message can come twice, from the API and over WebSocket. */
  addChat = (messages: ChatMessage[]) => {
    const all = new Map([...this.state.chat, ...messages].map((m) => [m.id, m]));
    this.#set({ chat: [...all.values()].sort((a, b) => a.id - b.id).slice(-200) });
  };

  /** Shows the waiting balls one at a time. */
  async #run() {
    if (this.#running) return;
    this.#running = true;
    const session = this.#session, back = this.state.status === 'syncing', missed: LiveBall[] = [];
    const long = this.#queue.filter((b) => !b.extra).length >= SUMMARY_FROM, pace = paceFor(this.#queue.length);
    this.#hurry = long;
    while (this.#queue.length) {
      const ball = this.#queue[0]!;
      if (back) missed.push(ball);
      else if (ball.review) { this.#set({ reviewing: true }); await this.#wait(REVIEW_MS); }
      if (session !== this.#session) break;
      this.#queue.shift();
      if (!this.#apply(ball, back ? (this.#hurry ? null : 'replay') : 'live')) break;
      if (back && !this.#hurry) await this.#wait(pace);
      if (session !== this.#session) break;
    }
    if (session !== this.#session) return;   // a newer connection has taken over
    this.#running = false;
    const here = missed.filter((b) => b.run === this.state.match?.run);
    if (back) this.#set({ status: 'live', missed: { balls: missed, long }, away: here.length ? [...this.state.away, [here[0]!.seq, here.at(-1)!.seq]] : this.state.away, marks: missed.length ? { ...this.state.marks, [missed.at(-1)!.seq]: 'Back live' } : this.state.marks });
    if (this.#queue.length) void this.#run();
  }

  /** Works out the new scorecard. If it ever differs from the server's own total, the scorecard is loaded again. */
  #apply(ball: LiveBall, arrived: State['arrived']): boolean {
    const last = this.state.balls[0]?.seq;
    if (last && ball.seq !== last + 1) { void this.load(); return false; }   // away for so long that the server no longer has the balls in between
    const before = this.state.match!, from = ball.run === before.run ? before : newMatch(ball.run);
    const match = matchOver(from) ? null : play(from, ball).match;
    if (match?.innings.at(-1)!.runs !== ball.totalRuns) { void this.load(); return false; }
    const { state } = this;
    // A new match starts with an empty feed. Only the wrap of the last one stays, below it.
    const feed = ball.run === before.run ? { intro: state.intro ?? ball.intro, balls: [ball, ...state.balls] } : { intro: ball.intro, lastWrap: state.balls[0]?.wrap ? { ...state.balls[0].wrap, summary: state.balls[0].summary } : null, balls: [ball], marks: {}, away: [] };
    this.#set({ ...feed, match, arrived, reviewing: false, updatedAt: Date.now() });
    if (Date.now() - this.#savedAt > SAVE_MS) this.#save();
    return true;
  }

  #wait(ms: number) { return new Promise<void>((resolve) => { this.#wake = resolve; setTimeout(resolve, ms); }); }
  skip = () => { this.#hurry = true; this.#wake(); };

  #close() {
    this.#session++;
    this.#running = false;
    clearTimeout(this.#retry);
    const ws = this.#ws;
    this.#ws = null;
    ws?.close();
    this.#wake();
  }
  #lost = () => {
    if (!this.state.match || this.state.status === 'error') return;
    this.#close();
    this.#save();
    const last = this.state.balls[0], { marks } = this.state;
    this.#set({ status: 'offline', reviewing: false, missed: null, marks: last ? { ...marks, [last.seq]: `Connection lost at ${last.over - 1}.${last.ball}` } : marks });
    if (!this.#off) this.#retry = window.setTimeout(this.reconnect, retryIn(this.#tries++));
  };
  #online = () => { if (this.state.status === 'error') void this.load(); else if (!this.#off && this.state.status === 'offline') this.reconnect(); };

  /** The wifi button, for showing what happens when a phone loses its connection. */
  disconnect = () => { this.#off = true; this.#lost(); };
  reconnect = () => {
    this.#off = false;
    clearTimeout(this.#retry);
    if (this.state.status !== 'offline') return;
    this.#set({ status: 'connecting' });
    if (this.#stale) void this.load();   // it may be hours old, so start again instead of replaying every ball since
    else this.#connect(true);
  };
  clearMissed = () => this.#set({ missed: null });
}
