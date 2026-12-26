import type { Duplex } from 'node:stream';
import type { WebSocket } from 'ws';
import { ballsAfter, lastBall, type SavedBall } from './balls.ts';
import type { Bus, Message, News } from './bus.ts';
import { pool } from './db.ts';
import { forgetTable } from './predictions.ts';

const KEEP = 3000;           // about 2 hours, like the engine keeps in the database. A longer history makes since=0 a very big answer
const BATCH = 500;           // replayed balls sent to a fan in one go
const TOO_SLOW = 1_000_000;  // bytes waiting for one fan before we drop them. They reconnect and catch up
const CHECK_MS = 500;
const QUIET_MS = 3000;

/** Sends every ball of one match to every fan connected to this server, in order and exactly once. */
export class Hub {
  readonly matchId: string;
  newest: SavedBall | null = null;
  #bus: Bus;
  #onError: (err: unknown) => void;
  #keep: number;
  #fans = new Set<WebSocket>();
  #away = new WeakSet<WebSocket>();                 // fans whose app is open but not on their screen
  #last = 0;                                        // seq of the newest ball sent to live fans
  #balls: string[] = [];                            // the newest balls, already written as JSON. The newest is #last
  #lastAt = 0;
  #ownAt = 0;                                       // when this server last bowled a ball itself
  #readAt = 0;
  #told = new Set<number>();                        // ids of the newest chat messages sent
  #reading: Promise<void> | null = null;
  #timer: NodeJS.Timeout | undefined;

  constructor(matchId: string, bus: Bus, onError: (err: unknown) => void, keep = KEEP) {
    this.matchId = matchId;
    this.#bus = bus;
    this.#onError = onError;
    this.#keep = keep;
  }

  async start() {
    this.#last = Math.max(0, ((await lastBall(pool, this.matchId))?.seq ?? 0) - this.#keep);
    await this.#read();   // fills #balls
    this.#bus.subscribe(this.matchId, (message: Message) => (message.type === 'ball' ? this.receive(message, false) : this.tell(message)));
    // Safety net: read the database when Redis is not connected, or when it has gone quiet.
    // Not while this server bowls: it has every ball already, and asking anyway used most of the free traffic.
    this.#timer = setInterval(() => {
      if (Date.now() - this.#ownAt < QUIET_MS) return;
      if (!this.#bus.ready() || Date.now() - this.#lastAt > QUIET_MS) void this.#read().catch(this.#onError);
    }, CHECK_MS);
  }

  stop() {
    clearInterval(this.#timer);
    for (const fan of this.#fans) fan.close(1001, 'Server restarting');
  }

  /** A new ball from this server's engine or from Redis. It is always in the database already. */
  receive(ball: SavedBall, own = true) {
    if (own) this.#ownAt = Date.now();
    if (ball.seq <= this.#last) return;                                          // already sent
    if (ball.seq === this.#last + 1) this.#send(ball);
    else void this.#read().catch(this.#onError);                                 // we missed some, so read them all
  }

  /** Anything that is not a ball. It has no seq and is not replayed: a fan who was away asks the API. */
  tell(news: News) {
    if (news.type === 'chat') {
      if (this.#told.has(news.id)) return;   // Redis also brings back our own messages
      this.#told.add(news.id);
      if (this.#told.size > 500) this.#told.delete(this.#told.values().next().value!);
    } else forgetTable(this.matchId);
    const json = JSON.stringify(news);
    for (const fan of this.#fans) if (fan.bufferedAmount <= TOO_SLOW) fan.send(json);
  }

  /** Tells the fans here and on every other server. */
  share(news: News) {
    this.tell(news);
    this.#bus.publish(this.matchId, news);
  }

  /** The app tells us when it goes off the screen and when it is back. Balls are sent either way. */
  looking(fan: WebSocket, yes: boolean) {
    if (yes) this.#away.delete(fan); else this.#away.add(fan);
  }

  /** Is anyone looking on this server, or reading the API in the last minute? A fan who never says is counted as looking. */
  watched(): boolean {
    return [...this.#fans].some((fan) => !this.#away.has(fan)) || Date.now() - this.#readAt < 60_000;
  }

  /** Every ball after `since`, ready to send. */
  after(since: number): string[] {
    this.#readAt = Date.now();
    const oldest = this.#last - this.#balls.length;   // seq just before the first ball we hold
    return this.#balls.slice(Math.max(0, since - oldest));
  }

  /** Without `since`, a fan starts from the next live ball. With it, they first get every ball they missed. */
  async join(fan: WebSocket, socket: Duplex, since: number | null) {
    if (since !== null && since > this.#last) await this.#read();   // this server may be a moment behind
    let sent = Math.min(since ?? this.#last, this.#last);
    while (sent < this.#last) {
      const end = this.#last, missed = this.after(sent), batch = missed.slice(0, BATCH);
      const delivered = new Promise((resolve) => {
        socket.cork();                                              // one network write for the whole batch
        batch.forEach((json, i) => fan.send(json, i === batch.length - 1 ? resolve : undefined));
        socket.uncork();
      });
      sent = end - missed.length + batch.length;
      if (sent === end) break;                                      // caught up. No waiting from here on, so no ball can slip in between
      await delivered;                                              // let live balls and other fans go in between
      if (fan.readyState !== fan.OPEN) return;
    }
    if (fan.readyState !== fan.OPEN) return;
    this.#fans.add(fan);
    fan.once('close', () => this.#fans.delete(fan));
  }

  #send(ball: SavedBall) {
    const json = JSON.stringify(ball);   // once per ball, not once per fan
    this.#last = ball.seq;
    this.newest = ball;
    this.#lastAt = Date.now();
    this.#balls.push(json);
    if (this.#balls.length > this.#keep) this.#balls.shift();
    for (const fan of this.#fans) {
      if (fan.bufferedAmount > TOO_SLOW) fan.terminate();
      else fan.send(json);
    }
  }

  /** Reads and sends everything after the last ball we have. Calls made while it runs share the same read. */
  #read(): Promise<void> {
    this.#reading ??= (async () => {
      try {
        for (const ball of await ballsAfter(pool, this.matchId, this.#last)) if (ball.seq > this.#last) this.#send(ball);
      } finally {
        this.#reading = null;
      }
    })();
    return this.#reading;
  }
}
