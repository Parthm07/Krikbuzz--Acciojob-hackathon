import type { Planned } from '../engine.ts';
import { writeCommentary } from './commentary.ts';
import type { Ask } from './llm.ts';

const SOON = 3;        // balls about to be bowled. The AI could not answer in time
const AHEAD = 48;      // two minutes of play
const BATCH = 30;      // one request writes this many lines, because free limits count requests
const TRIES = 3;
const PAUSE_MS = 30_000;

/**
 * Has the AI write commentary during the match, a minute or two before each ball is bowled.
 * The match never waits for it: a ball whose line is not ready uses its saved line.
 * Call the result after every ball with the balls still to come.
 */
export function liveCommentary(ask: Ask, watched: () => boolean, onError: (err: unknown) => void, onWritten: (lines: number, balls: number) => void = () => {}) {
  const tries = new WeakMap<Planned, number>(), fresh = new WeakSet<Planned>();
  let busy = false, resumeAt = 0;

  return async (upcoming: Planned[]) => {
    if (busy || Date.now() < resumeAt || !watched()) return;
    const todo = upcoming.slice(SOON, AHEAD).filter((b) => !fresh.has(b) && (tries.get(b) ?? 0) < TRIES).slice(0, BATCH);
    if (todo.length < BATCH) return;   // wait until a request is worth making
    busy = true;
    try {
      const lines = await writeCommentary(ask, todo, 1, undefined, 20_000);
      todo.forEach((ball, i) => {
        tries.set(ball, (tries.get(ball) ?? 0) + 1);   // a rejected line is asked for again with the next batch
        if (!lines[i]) return;
        ball.commentary = lines[i];
        fresh.add(ball);
      });
      onWritten(lines.filter(Boolean).length, todo.length);
    } catch (err) {
      resumeAt = Date.now() + PAUSE_MS;
      onError(err);
    } finally {
      busy = false;
    }
  };
}
