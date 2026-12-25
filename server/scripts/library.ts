/**
 * Plays matches in advance and asks AI for their commentary. Stop it at any time: it saves after every few balls and carries on next time.
 *   npm run library -w server -- 74      (how many matches to have. An even number)
 * Uses Gemini if its key is in .env, because Groq's small daily limit is kept for fans' questions. The files stay on this computer. To put them in the database in DATABASE_URL:
 *   npm run library -w server -- upload
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { writeCommentary, type Item } from '../src/ai/commentary.ts';
import { tellStory } from '../src/ai/story.ts';
import { pickStyle } from '../src/ai/styles.ts';
import { AiUnavailable, createAsk, providersFromEnv } from '../src/ai/llm.ts';
import { pool } from '../src/db.ts';
import type { LibraryBall } from '../src/library.ts';
import { migrate } from '../src/migrate.ts';
import { matchOver, newMatch, play, type Ball, type Match } from '../src/scorer.ts';
import { randomOutcome } from '../src/simulator.ts';

const LIBRARY = new URL('../library/', import.meta.url);
const read = (file: URL): LibraryBall[] | null => { try { return JSON.parse(readFileSync(file, 'utf8')) as LibraryBall[]; } catch { return null; } };

if (process.argv[2] === 'upload') {
  await migrate();
  let id = 0;
  for (let balls; (balls = read(new URL(`match-${id + 1}.json`, LIBRARY)));) {
    await pool.query('INSERT INTO library (id, balls) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET balls = excluded.balls', [++id, JSON.stringify(balls)]);
  }
  console.log(`${id} matches are in the database`);
  await pool.end();
  process.exit();
}

const wanted = Number(process.argv[2] ?? 74);
const providers = providersFromEnv();
if (!providers.length) throw new Error('Set GEMINI_API_KEY, GROQ_API_KEY or OLLAMA_MODEL in .env first');
const gemini = providers.filter((p) => p.name.startsWith('gemini')), writers = gemini.length ? gemini : providers;
const batch = writers[0]!.name === 'ollama' ? 4 : 30;   // small local models lose track of long lists, and 60 made duller lines
const TRIES = 4;
const ask = createAsk(writers, (err) => console.error(String(err)));
mkdirSync(LIBRARY, { recursive: true });
function save(file: URL, balls: LibraryBall[]) {
  const temp = new URL(`${file.href}.tmp`);
  writeFileSync(temp, `[\n${balls.map((b) => JSON.stringify(b)).join(',\n')}\n]\n`);
  renameSync(temp, file);   // so a stop half way never leaves a broken file
}

for (let id = 1; id <= wanted; id++) {
  const file = new URL(`match-${id}.json`, LIBRARY), part = new URL(`part-${id}.json`, LIBRARY);
  if (read(file)) continue;
  let balls = read(part);
  if (!balls) {
    balls = [];
    for (let match = newMatch(id); !matchOver(match);) {
      const outcome = randomOutcome(match);
      match = play(match, outcome).match;
      balls.push({ ...outcome, commentary: null });
    }
  }
  const items: Item[] = [];
  let match = newMatch(id);
  for (const outcome of balls) { const next = play(match, outcome); match = next.match; items.push({ ball: next.ball, after: match, style: pickStyle(next.ball, match, items.filter((x) => x.ball.innings === next.ball.innings && x.ball.over === next.ball.over).map((x) => x.style)), story: tellStory(next.ball, match, items.map((x) => x.ball)) }); }

  const started = Date.now(), tries = new Map<number, number>();
  // Rejected lines go to the back of the queue and join a later request, because free limits count requests.
  const queue = balls.flatMap((b, i) => (b.commentary ? [] : [i]));
  while (queue.length) {
    const group = queue.slice(0, batch);
    try {
      const lines = await writeCommentary(ask, group.map((k) => items[k]!), 1);
      queue.splice(0, group.length);
      group.forEach((k, n) => {
        balls[k]!.commentary = lines[n]?.text ?? null;
        balls[k]!.headline = lines[n]?.headline ?? null;
        tries.set(k, (tries.get(k) ?? 0) + 1);
        if (!lines[n] && tries.get(k)! < TRIES) queue.push(k);
      });
      save(part, balls);
    } catch (err) {
      if (!(err instanceof AiUnavailable)) throw err;
      console.log('AI is busy or over its limit. Trying again in a minute.');
      await sleep(60_000);
    }
  }
  save(file, balls);
  const written = balls.filter((b) => b.commentary).length;
  console.log(`Match ${id}: ${written} of ${balls.length} balls have AI commentary, ${Math.round((Date.now() - started) / 60_000)} min`);
}
