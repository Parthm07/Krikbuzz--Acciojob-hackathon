/**
 * Has AI rewrite the saved lines that fans would otherwise read during a live match: the plain balls, which are not written live.
 * It begins with the match that is played next, and saves after every request, so stop it at any time.
 *   npm run polish -w server -- 10         (how many matches)
 *   npm run live:polish -w server -- 10    (in the live database)
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, isReport, writeCommentary } from '../src/ai/commentary.ts';
import { weight } from '../src/ai/live.ts';
import { AiUnavailable, createAsk, providersFromEnv } from '../src/ai/llm.ts';
import { tellStory } from '../src/ai/story.ts';
import { pickStyle, type Style } from '../src/ai/styles.ts';
import { pool } from '../src/db.ts';
import { keepLines, savedLibrary } from '../src/library.ts';
import { matchOver, newMatch, play, type Ball } from '../src/scorer.ts';

const matches = Number(process.argv[2] ?? 5), BATCH = 30, OFTEN_MS = 20_000;   // the live match needs the same free limit
const ask = createAsk(providersFromEnv().filter((p) => p.name.startsWith('gemini')), (err) => console.error(String(err)));
const { rows: [now] } = await pool.query<{ run: number | null }>("SELECT max(run) AS run FROM balls WHERE match_id = 'demo'");
let failures = 0;

for (let run = (now?.run ?? 0) + 1, end = run + matches; run < end; run++) {
  const script = await savedLibrary(pool, run), earlier: Ball[] = [], items = [];
  let match = newMatch(run), styles: Style[] = [];
  for (const [index, saved] of script.entries()) {
    if (matchOver(match)) break;
    const next = play(match, saved), last = earlier.at(-1);
    match = next.match;
    if (last?.over !== next.ball.over || last.innings !== next.ball.innings) styles = [];
    const story = tellStory(next.ball, match, earlier), style = saved.style ?? pickStyle(next.ball, match, styles);
    styles.push(style);
    earlier.push(next.ball);
    const plain = weight({ ball: next.ball, story, improved: true }) < 2;   // the others are written live
    if (!saved.style && plain && (!saved.commentary || isReport(saved.commentary) || isReport(describe(next.ball, match)))) items.push({ index, ball: next.ball, after: match, style, story });
  }
  let kept = 0;
  for (let i = 0; i < items.length; i += BATCH) {
    const group = items.slice(i, i + BATCH), started = Date.now();
    try {
      const lines = await writeCommentary(ask, group, 1);
      const good = group.flatMap(({ index, ball, style }, k) => (lines[k] ? [{ index, ball, style, commentary: lines[k].text, headline: lines[k].headline }] : []));
      await keepLines(pool, good);
      kept += good.length;
      failures = 0;
    } catch (err) {
      if (!(err instanceof AiUnavailable)) throw err;
      if (++failures > 5) { console.log('AI is over its limit for now. Run this again later.'); await pool.end(); process.exit(); }
      i -= BATCH;
      await sleep(60_000);
    }
    await sleep(Math.max(0, OFTEN_MS - (Date.now() - started)));
  }
  console.log(`Match ${run}: ${kept} of ${items.length} plain lines rewritten`);
}
await pool.end();
