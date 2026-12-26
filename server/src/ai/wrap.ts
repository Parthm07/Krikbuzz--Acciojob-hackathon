import type { SavedBall } from '../balls.ts';
import type { Ball, Match } from '../scorer.ts';
import type { Wrap } from '../wrap.ts';
import { clean, PLAYERS, strings, surname } from './commentary.ts';
import { strangeTeam } from '../teams.ts';
import type { Ask } from './llm.ts';
import { tables } from './tables.ts';

export type WrapFacts = Omit<Wrap, 'text'>;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : /ch$/.test(word) ? 'es' : 's'}`;
const best = <T>(list: T[], score: (x: T) => number) => list.reduce((a, b) => (score(b) > score(a) ? b : a));

/** Everything the wrap may say, counted from the balls of a finished match. */
export function wrapOf(match: Match, balls: Ball[]): WrapFacts {
  const [first, second] = match.innings as [Match['innings'][0], Match['innings'][0]];
  const winner = second.runs === first.runs ? null : second.runs > first.runs ? second.battingTeam : first.battingTeam;
  const left = 120 - second.legalBalls;
  const result = !winner ? 'The match is tied'
    : winner === first.battingTeam ? `${winner} win by ${plural(first.runs - second.runs, 'run')}`
    : `${winner} win by ${plural(10 - second.wickets, 'wicket')}${left ? ` with ${plural(left, 'ball')} left` : ' off the last ball'}`;

  // Points for the whole match, from the same table that Ask reads.
  const players = tables(match, balls as SavedBall[]).find((t) => t.name === 'players')!;
  const total = new Map<string, { name: string; team: string; runs: number; wickets: number; catches: number; points: number }>();
  for (const row of players.rows) {
    const r = Object.fromEntries(players.columns.map((c, i) => [c, row[i]])) as { team: string; player: string; runs: number; wickets: number; catches: number; points: number };
    const t = total.get(r.player) ?? { name: r.player, team: r.team, runs: 0, wickets: 0, catches: 0, points: 0 };
    for (const key of ['runs', 'wickets', 'catches', 'points'] as const) t[key] += r[key];
    total.set(r.player, t);
  }
  const star = best([...total.values()], (p) => p.points + (p.team === winner ? 0.5 : 0));   // when level, someone who won
  const did = [star.runs && plural(star.runs, 'run'), star.wickets && plural(star.wickets, 'wicket'), star.catches && plural(star.catches, 'catch')].filter(Boolean).join(' and ');

  return {
    winner, result, best: { name: star.name, did }, turn: winner && bigOver(balls, winner),
    innings: match.innings.map((s) => {
      const bat = best(s.batters, (b) => b.runs), bowl = best(s.bowlers, (b) => b.wickets * 1000 - b.runs);
      return {
        team: s.battingTeam, runs: s.runs, wickets: s.wickets, overs: `${Math.floor(s.legalBalls / 6)}.${s.legalBalls % 6}`,
        batter: { name: bat.name, runs: bat.runs, balls: bat.balls }, bowler: { name: bowl.name, wickets: bowl.wickets, runs: bowl.runs },
      };
    }),
  };
}

/** The over that helped the winner most. A usual over is 8 runs, and a wicket counts as 8 more. */
function bigOver(balls: Ball[], winner: string): string {
  const overs = Object.values(Object.groupBy(balls, (b) => `${b.innings}-${b.over}`)).map((of) => {
    const runs = of!.reduce((n, b) => n + b.runsBat + b.extras, 0), wickets = of!.filter((b) => b.wicket).length, batting = of![0]!.battingTeam === winner;
    return { runs, wickets, batting, over: of![0]!.over, innings: of![0]!.innings, swing: (runs - 8 - 8 * wickets) * (batting ? 1 : -1) };
  });
  const o = best(overs, (x) => x.swing);
  return `The big moment was over ${o.over} of the ${o.innings === 1 ? 'first innings' : 'chase'}, when ${winner} ${o.batting ? `hit ${plural(o.runs, 'run')}` : o.wickets ? `took ${plural(o.wickets, 'wicket')} and gave away ${plural(o.runs, 'run')}` : `gave away only ${plural(o.runs, 'run')}`}`;
}

/** The plain wrap. It is the AI's only source, and is shown when the AI's own words are not ready. */
export function describeWrap(w: WrapFacts): string {
  const sides = w.innings.map((s, i) => `${s.team} ${i ? 'replied with' : 'made'} ${s.runs}/${s.wickets} in ${s.overs} overs. ${s.batter.name} top scored with ${s.batter.runs} off ${plural(s.batter.balls, 'ball')}, and ${s.bowler.name} took ${plural(s.bowler.wickets, 'wicket')} for ${plural(s.bowler.runs, 'run')}.`);
  return `${w.result}. ${sides.join(' ')} ${w.turn ? `${w.turn}. ` : ''}The player of the match is ${w.best.name}, with ${w.best.did}.`;
}

/** Things people say about a match that our data does not hold. */
export const NOT_KNOWN = /\b(crowd|fans?|stadium|umpire|captain|series|final|trophy|histor\w*|record|season|weather|rain|toss|pitch|century|hundred|hat-?trick|fifty|half-century|unbeaten|debut|sixes|fours|boundar\w*|dropped|last over|final over|last ball)\b/;

/** What is wrong with a wrap, or null. */
export function wrapProblem(text: string, w: WrapFacts): string | null {
  const facts = describeWrap(w), count = text.split(/\s+/).length, low = text.toLowerCase();
  if (count < 35 || count > 130) return `length ${count}`;
  if (/[^\x20-\x7e]/.test(text)) return 'odd characters';
  const told = text.replace(/(\d)\.(\d)/g, '$1 $2');   // the point in "20.0 overs" does not end a sentence
  const known = facts.match(/\d+/g)!;
  for (const [n] of low.matchAll(/\d+/g)) if (!known.includes(n)) return `number ${n}`;
  for (const [i, word] of ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'].entries()) if (new RegExp(`\\b${word}\\b`).test(low) && !(word === 'two' && /\btwo (teams|sides)\b/.test(low)) && !known.includes(String(i + 2))) return `number ${word}`;
  const unknown = NOT_KNOWN.exec(low)?.[0];
  if (unknown && !facts.includes(unknown)) return `not in the data: ${unknown}`;
  for (const p of PLAYERS) if (new RegExp(`\\b${p}\\b`).test(text) && !facts.includes(p)) return `player ${p}`;
  if (!w.innings.every((s) => text.includes(surname(s.team)))) return 'team not named';
  if (strangeTeam(text, w.innings.map((s) => s.team))) return 'a team of another match';

  if (/target (?:of|at) (\d+)/.exec(low) && Number(/target (?:of|at) (\d+)/.exec(low)![1]) !== w.innings[0]!.runs + 1) return 'target';   // one more than the score

  const margin = /\bby (\d+ (?:run|wicket)s?)\b/;
  if (margin.exec(low) && margin.exec(low)![1] !== margin.exec(facts)?.[1]) return 'margin';
  if (w.winner) {
    const loser = surname(w.innings.find((s) => s.team !== w.winner)!.team);
    if (!new RegExp(`${surname(w.winner)}\\b[^.!?]*\\b(win|wins|won|beat|beats|victory|defeat|home)\\b|\\b(win|victory) for (the )?(\\w+ )?${surname(w.winner)}`).test(told)) return 'winner not told';
    if (new RegExp(`${loser}\\b(?![^.!?]*${surname(w.winner)})[^.!?]*\\b(win|wins|won|beat|beats|victory)\\b`).test(told)) return 'wrong winner';
  } else if (!/\b(tie|tied|level)\b/.test(low)) return 'tie not told';

  // Figures must stand in the same sentence as the player they belong to.
  const wicketsOf = [...w.innings.map((s) => s.bowler), { name: w.best.name, wickets: Number(/(\d+) wicket/.exec(w.best.did)?.[1]) }];
  for (const s of text.replace(/\b([A-Z])\. (?=[A-Z])/g, '').split(/(?<=[.!?]) /)) {
    for (const [, runs, balls] of s.matchAll(/\b(\d+)(?: runs?)? (?:off|from) (?:just |only )?(\d+)\b/g)) if (!w.innings.some(({ batter: b }) => b.runs === Number(runs) && b.balls === Number(balls) && s.includes(surname(b.name)))) return 'wrong batter figures';
    for (const [whole, n] of s.matchAll(/\b(\d+) wickets?\b/g)) if (!w.result.includes(whole) && !w.turn?.includes(whole) && !wicketsOf.some((b) => b.wickets === Number(n) && s.includes(surname(b.name)))) return 'wrong bowler figures';
    if (/player of the match/i.test(s) && !s.includes(surname(w.best.name))) return 'wrong player of the match';
  }
  return null;
}

export async function writeWrap(ask: Ask, w: WrapFacts, timeoutMs = 20_000): Promise<string | null> {
  const { text } = await ask<{ text: string }>({
    system: `The cricket match has just ended and you are the commentator signing off. In simple spoken English, 50 to 90 words, tell the story of the match, not a report of it. Mix short and long sentences.
Open with the result and how it felt: a big win, a comfortable one, or one that went to the wire. Then the first innings, the reply, the big moment, and close on the player of the match and why.
Use only the facts you are given. You need not use them all: pick the figures that tell the story. Keep each figure with the right player, in the same sentence as the name, in digits as given, such as "54 off 33 balls". Use surnames only. Name both teams. Say a team made or posted a score, never that it set a target. Call it the big moment, never say what other people felt, planned or did. Add nothing about crowds, history or how the runs were hit. No emojis or headings.

Example of the voice, for another match: "What a finish! Pune Panthers get home by 1 wicket, off the very last ball. Kochi Kites had set them plenty to do, with Subbu making 58 off 31 balls. Then came over 12 of the chase, and 24 runs from it. Suddenly it was on. Desai stood tall with 71 off 44 balls, and that is why he is your player of the match."`,
    user: describeWrap(w), schema: strings('text'), maxTokens: 400, timeoutMs,
  });
  const story = clean(text ?? '');
  return wrapProblem(story, w) ? null : story;
}
