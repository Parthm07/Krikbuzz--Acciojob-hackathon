import type { Planned } from '../engine.ts';
import { writeCommentary, writeOpening } from './commentary.ts';
import type { Ask } from './llm.ts';
import { writeSummary } from './summary.ts';
import { writeWrap } from './wrap.ts';

const SOON = 4;        // balls about to be bowled. The AI could not answer in time
const AHEAD = 68;      // almost three minutes of play
const GROUP = 50;      // of this many balls in a row...
const BATCH = 40;      // ...the AI is asked for the 40 that matter most, all in one request, because free limits count requests. Some lines fail the checks, so at least 70% of all balls get a new one
const TRIES = 3;
const PAUSE_MS = 30_000;

/** How much a ball deserves a fresh line. Most other balls are plain dots and singles, which have a saved one. */
export function weight({ ball, story, improved }: Pick<Planned, 'ball' | 'story' | 'improved'>): number {
  let w = 0;
  if (ball.wicket || ball.review || ball.runsBat >= 4) w += 4;
  if (ball.ball === 6 && !ball.extra) w += 2;                               // the end of an over
  if (['last over', 'tense', 'desperate'].includes(story.mood)) w += 2;     // a close finish
  if (story.facts) w += 1;                                                  // it means something for the match
  return improved ? w : w + 0.5;                                            // of two equal balls, the one whose saved line can still get better
}

/**
 * Has the AI write commentary during the match, the summary of each innings, the wrap, and the opening of the next one, a minute or two before each ball is bowled.
 * At least 70% of balls get a new line, those that matter most first. The others use their saved line, and so does a ball whose line is not ready, because the match never waits.
 * Call the result after every ball with the balls still to come.
 */
export function liveCommentary(ask: Ask, watched: () => boolean, onError: (err: unknown) => void, onWritten: (written: Planned[], asked: number) => void = () => {}) {
  const tries = new WeakMap<Planned, number>(), stories = new WeakMap<object, number>(), settled = new WeakSet<Planned>();   // settled: no line needed any more
  let busy = false, resumeAt = 0;

  return async (upcoming: Planned[]) => {
    if (busy || Date.now() < resumeAt || !watched()) return;
    // An opening, a summary or a wrap that still needs its words.
    const story = upcoming.slice(SOON).flatMap((b) => [b.intro, b.summary, b.wrap]).find((s) => s && !s.text && (stories.get(s) ?? 0) < TRIES);
    const waiting = upcoming.slice(SOON, AHEAD).filter((b) => !settled.has(b)), again = waiting.filter((b) => tries.has(b));   // again: their line was rejected
    const group = waiting.filter((b) => !tries.has(b)).slice(0, GROUP);
    if (!story && group.length < GROUP) return;   // wait until a request is worth making
    const best = group.toSorted((a, b) => weight(b) - weight(a)).slice(0, BATCH - again.length);
    const todo = waiting.filter((b) => again.includes(b) || best.includes(b));   // in the order they are bowled
    busy = true;
    try {
      if (story) {
        stories.set(story, (stories.get(story) ?? 0) + 1);
        if ('ground' in story) story.text = await writeOpening(ask, story);
        else if ('facts' in story) story.text = await writeSummary(ask, story.facts);
        else story.text = await writeWrap(ask, story);
        return;   // the lines are written after the next ball
      }
      const lines = await writeCommentary(ask, todo, 2, undefined, 20_000);   // 40 lines take 6 to 12 seconds. Rejected lines are asked for once more right away
      for (const ball of group) if (!best.includes(ball)) settled.add(ball);
      todo.forEach((ball, i) => {
        tries.set(ball, (tries.get(ball) ?? 0) + 1);   // a rejected line is asked for again with the next batch
        if (lines[i] || tries.get(ball)! >= TRIES) settled.add(ball);
        if (!lines[i]) return;
        ball.commentary = lines[i].text;
        ball.headline = lines[i].headline;
      });
      onWritten(todo.filter((_, i) => lines[i]), todo.length);
    } catch (err) {
      resumeAt = Date.now() + PAUSE_MS;
      onError(err);
    } finally {
      busy = false;
    }
  };
}
