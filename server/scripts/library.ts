/**
 * Plays matches in advance and asks AI for their commentary. Stop it at any time: it saves after every few balls and carries on next time.
 *   npm run library -w server -- 74      (how many matches to have. An even number)
 * Uses the AI providers set in .env. The files stay on this computer. To put them in the database in DATABASE_URL:
 *   npm run library -w server -- upload
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { writeCommentary } from '../src/ai/commentary.ts';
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
const batch = providers[0]!.name === 'ollama' ? 4 : 30;   // small local models lose track of long lists
const ask = createAsk(providers, (err) => console.error(String(err)));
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
  const items: { ball: Ball; after: Match }[] = [];
  let match = newMatch(id);
  for (const outcome of balls) { const next = play(match, outcome); match = next.match; items.push({ ball: next.ball, after: match }); }

  const started = Date.now(), todo = balls.flatMap((b, i) => (b.commentary ? [] : [i]));
  for (let i = 0; i < todo.length;) {
    const group = todo.slice(i, i + batch);
    try {
      const lines = await writeCommentary(ask, group.map((k) => items[k]!));
      group.forEach((k, n) => { balls[k]!.commentary = lines[n]!; });
      save(part, balls);
      i += batch;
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
