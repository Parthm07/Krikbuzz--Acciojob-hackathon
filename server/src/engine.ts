import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import { brief, describe, describeConditions, reword, shout, withoutSpeed } from './ai/commentary.ts';
import { factsOf, withFact, type Fact } from './ai/facts.ts';
import { tellStory, type Story } from './ai/story.ts';
import { describeWrap, wrapOf, type WrapFacts } from './ai/wrap.ts';
import { plainSummary, summaryOf, type SummaryFacts } from './ai/summary.ts';
import { pickStyle, type Style } from './ai/styles.ts';
import { loadMatch, saveBall, type SavedBall } from './balls.ts';
import { conditionsOf, type Conditions } from './conditions.ts';
import { pool } from './db.ts';
import { savedLibrary, type Library, type LibraryBall } from './library.ts';
import { inningsOver, matchOver, newMatch, play, type Ball, type Match } from './scorer.ts';
import { randomOutcome } from './simulator.ts';
import type { Summary } from './wrap.ts';

/** A ball that is decided but not bowled yet. Its commentary may still be replaced. */
export interface Planned {
  ball: Ball;
  after: Match;
  style: Style;                 // how the AI should tell it, and how the app lays it out
  story: Story;                 // what the ball means for the match
  commentary: string;
  headline: string;
  facts: Fact[];                // counted from the balls. One may be added to the line when the ball is bowled
  index: number | null;         // its place in the library match, if it came from one
  improved: boolean;            // its saved line was written during an earlier live match
  intro: Conditions & { text: string | null } | null;   // only on the first ball of a match
  wrap: WrapFacts & { text: string | null } | null;     // only on the last
  summary: { facts: SummaryFacts; text: Summary | null } | null;   // only on the last of an innings. text is null until the AI has written it
}

interface Options {
  matchId: string;
  onBall: (ball: SavedBall) => void;      // called only after the ball is saved
  onError: (err: unknown) => void;
  onUpcoming?: (balls: Planned[]) => unknown;   // called after each ball with the balls still to come. Never waited for
  ballMs?: number;        // the brief asks for at least one ball every 3 seconds
  library?: Library;      // where to get matches written in advance
  keepRuns?: number;      // older matches to keep. 74 is about 12 hours
}

const LOCK = 727002;
const LOOK_AHEAD = 70;  // balls decided in advance, so AI has time to write about them
const HURRY_MS = 300;   // between balls an admin asked for
const RETRY_MS = 250;   // a standby server must take over inside the 3 second limit

/**
 * Keeps one match going forever. Run it on every server: a database lock lets only one of them bowl,
 * and another takes over when that one stops.
 *
 * Balls are decided a little before they are bowled, so AI can write fresh commentary for them without ever delaying one.
 * Matches come from the library, whose saved AI lines are used when a fresh one is not ready.
 * After the last one it starts again from the first, as new matches with new seq and run numbers.
 */
export function startEngine({ matchId, onBall, onError, onUpcoming, ballMs = 2500, library = savedLibrary, keepRuns = 74 }: Options) {
  const stop = new AbortController();
  const wait = (ms: number, also?: AbortSignal) => sleep(ms, undefined, { signal: also ? AbortSignal.any([stop.signal, also]) : stop.signal }).catch(() => {});
  let bowling = false, hurried = 0, hurry = new AbortController();   // balls an admin asked for right away
  /** Bowls the next balls without the usual wait. False if another server has this match. */
  const bowlNow = (balls: number) => {
    if (!bowling) return false;
    hurried = Math.min(6, hurried + balls);
    hurry.abort();
    return true;
  };

  async function bowl(client: PoolClient) {
    // Pick up where the saved balls end.
    const { match, seq: lastSeq, balls: saved } = await loadMatch(client, matchId);
    let seq = lastSeq, run = match.run;
    const plan: Planned[] = [];
    let earlier: Ball[] = saved;   // of the match being planned
    let styles: Style[] = [];      // of the over being planned
    const said: string[] = [];     // the kinds of fact added to the last few lines
    const add = (from: Match, script: LibraryBall[], played = 0) => {   // played: balls of this match already bowled
      for (let m = from, i = 0; !matchOver(m); i++) {
        const next = play(m, script[played + i] ?? randomOutcome(m));
        m = next.match;
        if (earlier.at(-1)?.run !== m.run) earlier = [];
        const story = tellStory(next.ball, m, earlier), facts = factsOf(next.ball, m, earlier);
        earlier = [...earlier, next.ball];
        const saved = script[played + i], last = plan.at(-1)?.ball;
        if (last?.over !== next.ball.over || last.innings !== next.ball.innings) styles = [];
        const style = saved?.style ?? pickStyle(next.ball, m, styles);
        styles.push(style);
        plan.push({
          ball: next.ball, after: m, style, story, facts,
          commentary: saved?.style && saved.commentary ? saved.commentary : reword(brief((saved?.commentary && withoutSpeed(saved.commentary)) ?? describe(next.ball, m)), next.ball),
          headline: saved?.headline || saved?.iconic || shout(next.ball, plan.slice(-30).map((p) => p.headline)),
          index: saved ? played + i : null, improved: Boolean(saved?.style),
          intro: played + i === 0 ? { ...conditionsOf(m.run), text: null } : null,
          wrap: matchOver(m) ? { ...wrapOf(m, earlier), text: null } : null,
          summary: inningsOver(m) ? { facts: summaryOf(m, earlier), text: null } : null,
        });
      }
    };
    // Finish the match we were in, unless the library has changed since it started.
    const script = await library(client, run);
    const same = saved.every((ball, i) => isDeepStrictEqual(script[i]?.detail, ball.detail));
    add(match, same ? script : [], saved.length);

    while (!stop.signal.aborted) {
      const started = Date.now();
      while (plan.length < LOOK_AHEAD) add(newMatch(++run), await library(client, run));
      const next = plan.shift()!;
      const ball: SavedBall = {
        type: 'ball', seq: seq + 1, at: new Date().toISOString(), ...next.ball,
        commentary: withFact(next.commentary, next.facts, said), headline: next.headline, style: next.style,
        intro: next.intro && { ...next.intro, text: next.intro.text ?? describeConditions(next.intro) },
        wrap: next.wrap && { ...next.wrap, text: next.wrap.text ?? describeWrap(next.wrap) },
        summary: next.summary && (next.summary.text ?? plainSummary(next.summary.facts)),
      };
      if (ball.innings === 1 && ball.over === 1) await client.query('DELETE FROM balls WHERE match_id = $1 AND run < $2', [matchId, ball.run - keepRuns]);
      await saveBall(client, matchId, ball);
      seq = ball.seq;
      try { onBall(ball); void Promise.resolve(onUpcoming?.(plan)).catch(onError); } catch (err) { onError(err); }   // a listener must not stop the match
      if (hurried) { hurried--; await wait(HURRY_MS); continue; }
      hurry = new AbortController();
      await wait(ballMs - (Date.now() - started), hurry.signal);
      if (hurry.signal.aborted) hurried--;   // the ball that comes now is the first one asked for
    }
  }

  const finished = (async () => {
    while (!stop.signal.aborted) {
      let client: PoolClient | undefined;
      try {
        client = await pool.connect();
        client.on('error', () => {});   // a dropped connection also fails the next query, which is handled below
        // The lock belongs to this connection, so it is freed if this server dies.
        const lock = async () => (await client!.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1, hashtext($2)) AS ok', [LOCK, matchId])).rows[0]!.ok;
        while (!stop.signal.aborted) {
          if (await lock()) { bowling = true; try { await bowl(client); } finally { bowling = false; } }
          else await wait(RETRY_MS);
        }
      } catch (err) {
        onError(err);
        await wait(RETRY_MS);
      } finally {
        client?.release(true);   // close the connection, which frees the lock
      }
    }
  })();

  return { bowlNow, stop: () => { stop.abort(); return finished; } };
}
