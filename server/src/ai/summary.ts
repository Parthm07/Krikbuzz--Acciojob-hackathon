import type { Ball, Match } from '../scorer.ts';
import type { Summary } from '../wrap.ts';
import { clean, PLAYERS, strings, surname } from './commentary.ts';
import { strangeTeam } from '../teams.ts';
import type { Ask } from './llm.ts';
import { NOT_KNOWN } from './wrap.ts';

/** Everything a summary may say, as true sentences. Code picks and counts all of it, also which three things are the highlights. */
export interface SummaryFacts { innings: 1 | 2; team: string; other: string; winner: string | null; score: string; ending: string; highlights: [string, string, string] }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const best = <T>(list: T[], score: (x: T) => number) => list.reduce((a, b) => (score(b) > score(a) ? b : a));
const runsOf = (balls: Ball[]) => balls.reduce((n, b) => n + b.runsBat + b.extras, 0);

/** Counted when an innings has just ended. `balls` are the balls of the match so far. */
export function summaryOf(after: Match, balls: Ball[]): SummaryFacts {
  const now = after.innings.at(-1)!, innings = after.innings.length as 1 | 2, mine = balls.filter((b) => b.innings === innings), first = after.innings[0]!;
  const team = now.battingTeam, other = now.bowlingTeam, overs = `${Math.floor(now.legalBalls / 6)}.${now.legalBalls % 6}`;

  const bat = best(now.batters, (b) => b.runs), bowl = best(now.bowlers, (b) => b.wickets * 1000 - b.runs);
  const shots = [bat.fours && plural(bat.fours, 'four'), bat.sixes && `${bat.sixes} ${bat.sixes === 1 ? 'six' : 'sixes'}`].filter(Boolean).join(' and ');
  // A partnership ends with a wicket, and the last one with the innings.
  const stands: Ball[][] = [[]];
  for (const b of mine) { stands.at(-1)!.push(b); if (b.wicket) stands.push([]); }
  const stand = best(stands, runsOf), standRuns = runsOf(stand), [a, b] = [stand[0]!.striker, stand[0]!.nonStriker];
  const over = best(Object.values(Object.groupBy(mine, (x) => x.over)) as Ball[][], runsOf);

  const batting = `${bat.name} top scored with ${bat.runs} off ${plural(bat.balls, 'ball')}${shots && `, with ${shots}`}${bat.runs >= 100 ? ', a century' : bat.runs >= 50 ? ', a half-century' : ''}.`;
  const together = `${a} and ${b} put on ${standRuns} together, the biggest partnership.`;
  const big = `Over ${over[0]!.over} was the biggest, with ${plural(runsOf(over), 'run')}.`;
  const bowling = `${bowl.name} was the best bowler, with ${plural(bowl.wickets, 'wicket')} for ${plural(bowl.runs, 'run')}.`;

  const chased = innings === 2 && now.runs > first.runs, left = 120 - now.legalBalls;
  return {
    innings, team, other, winner: innings === 1 || now.runs === first.runs ? null : chased ? team : other,
    score: `${team} made ${now.runs}/${now.wickets} in ${overs} overs.`,
    ending: innings === 1 ? `${other} need ${now.runs + 1} to win.` : chased ? `They win the match with ${plural(left, 'ball')} left.` : now.runs === first.runs ? 'The match is tied.' : `${other} win the match by ${plural(first.runs - now.runs, 'run')}.`,
    highlights: bowl.wickets ? [batting, bowling, standRuns >= 50 ? together : big] : [batting, together, big],
  };
}

/** The plain summary. It is the AI's only source, and is shown when the AI's own words are not ready. */
export const plainSummary = (f: SummaryFacts): Summary => ({ innings: f.innings, team: f.team, text: `${f.score} ${f.ending}`, highlights: f.highlights });

/** What is wrong with a text that may use only these true sentences, or null. */
export function claimProblem(text: string, facts: string[]): string | null {
  const all = facts.join(' '), low = text.toLowerCase();
  if (/[^\x20-\x7e]/.test(text)) return 'odd characters';
  const unknown = NOT_KNOWN.exec(low)?.[0];
  if (unknown && !all.toLowerCase().includes(unknown)) return `not in the data: ${unknown}`;
  if (/\b(?:only|lone|sole) (?:\w+ )?(?:wicket|bowler|batter|partnership)|\b(?:close|tight|thrilling) (?:finish|game|contest)\b/.test(low)) return 'a guess';   // nothing we were told says so
  if (/(?<!half-)\b(?:century|hundred)\b/.test(low) && !/(?<!half-)\bcentury\b/.test(all)) return 'false century';
  for (const p of PLAYERS) if (new RegExp(`\\b${p}\\b`).test(text) && !all.includes(p)) return `player ${p}`;
  // Numbers written as words become digits, so one rule covers both. "1 six" and "a four" are shots.
  const WORDS = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  const told = text.replace(/\b(two|three|four|five|six|seven|eight|nine|ten)\b/gi, (w, _g, at: number) => (/^ (?:teams|sides)\b/.test(text.slice(at + w.length)) || /\b(?:\d|a|one) $/.test(text.slice(0, at)) ? w : String(WORDS.indexOf(w.toLowerCase()) + 2)));
  const known = facts.map((f) => ({ numbers: [...(f.match(/\d+/g) ?? [])] as string[], players: PLAYERS.filter((p) => new RegExp(`\\b${p}\\b`).test(f)) }));
  for (const s of told.replace(/(\d)\.(\d)/g, '$1 $2').replace(/\b([A-Z])\. (?=[A-Z])/g, '').split(/(?<=[.!?]) /)) {
    const named = PLAYERS.flatMap((p) => [...s.matchAll(new RegExp(`\\b${p}\\b`, 'g'))].map((m) => ({ p, at: m.index }))).sort((x, y) => x.at - y.at);
    for (const m of s.matchAll(/\d+/g)) {
      const from = known.filter((f) => f.numbers.includes(m[0]));
      if (!from.length) return `number ${m[0]}`;
      // A player's figure must stand next to that player: the last name before it, or else the first one after it.
      const who = named.findLast((x) => x.at < m.index) ?? named[0];
      if (!from.some((f) => !f.players.length || (who && f.players.includes(who.p)))) return `${m[0]} is not ${who?.p ?? 'told'}'s`;
    }
    // Figures that belong together: "58 off 31", "3 wickets", "for 24 runs".
    for (const [pair, x, y] of s.matchAll(/\b(\d+)(?: runs?)? (?:off|from) (?:just |only )?(\d+)\b/g)) if (!all.includes(`${x} off ${y}`)) return `numbers ${pair}`;
    for (const [n, what] of [...s.matchAll(/\b\d+ (wicket|four|six|ball)(?:s|es)?\b/g)].map((m) => [m[0], m[1]] as const)) if (!all.includes(n.replace(/(?:s|es)$/, '')) && !(what === 'ball' && all.includes(n))) return `figure ${n}`;
  }
  return null;
}

/** What is wrong with the story of an innings, or null. */
export function summaryProblem(text: string, f: SummaryFacts): string | null {
  const count = text.split(/\s+/).length, team = surname(f.team), other = surname(f.other), city = (t: string) => t.split(' ')[0]!;
  if (count < 18 || count > 75) return `length ${count}`;
  const wrong = claimProblem(text, [f.score, f.ending, ...f.highlights]);
  if (wrong) return wrong;
  if (![team, city(f.team)].some((n) => text.includes(n))) return 'team not named';
  if (strangeTeam(text, [f.team, f.other])) return 'a team of another match';
  const won = /\b(win|wins|won|beat|beats|victory|triumph)\b/i, names = (t: string) => new RegExp(`\\b(${surname(t)}|${city(t)})\\b`);
  for (const s of text.replace(/(\d)\.(\d)/g, '$1 $2').split(/(?<=[.!?]) /)) {
    if (!won.test(s)) continue;
    if (f.innings === 1) { if (!/\b(to win|needs?|require[sd]?|for (?:the |a )?(?:win|victory))\b/i.test(s) || !names(f.other).test(s)) return 'nobody has won yet'; }
    else if (!f.winner) return 'nobody won';
    else if (names(f.winner === f.team ? f.other : f.team).test(s) && !names(f.winner).test(s)) return 'wrong winner';
  }
  if (f.innings === 2 && f.winner && !text.split(/(?<=[.!?]) /).some((s) => won.test(s) || /\b(chase|home|fall|fell|short|lose|lost)\b/i.test(s))) return 'result not told';
  if (f.innings === 2 && f.winner === f.team && /\b(fall|fell) short\b|\b(lose|lost)\b(?! \d)/i.test(text)) return 'wrong winner';
  if (f.innings === 2 && !f.winner && !/\b(tie|tied|level)\b/i.test(text)) return 'tie not told';
  if (new RegExp(`\\b(${other}|${city(f.other)})\\b (?:made|posted|scored|put|finish|finished|reached)\\b`).test(text)) return 'wrong team';
  return null;
}

/** The AI's words for the story and the three highlights. Whatever fails the check keeps its plain sentence. Null if the story itself failed. */
export async function writeSummary(ask: Ask, f: SummaryFacts, timeoutMs = 20_000): Promise<Summary | null> {
  const { text, first, second, third } = await ask<{ text: string; first: string; second: string; third: string }>({
    system: `An innings of a cricket match has just ended. In simple, lively English, sum it up for a fan who missed it.
text: 2 or 3 sentences, 25 to 50 words. Say what the batting side made, who shaped the innings, and what it means now. Write like a fan telling a friend: short words, some spark, no report phrases such as "posted a total", "secured victory", "led the charge" or "anchored the innings".
first, second, third: the three highlights you are given, in the same order, each told again in your own words in one sentence of 6 to 14 words. Keep the player and every number.
Use only the facts you are given. Keep each figure right after the name of its own player, in digits as given, such as "58 off 31". Use surnames only. All numbers in digits. Never say "only", speak of the final over, or guess how the match will go. Do not say what anyone felt or planned, and add nothing about crowds, history or the pitch. ${f.innings === 1 ? 'Nobody has won yet: say how many the other side need.' : 'This side was chasing. Say who won, or that it is a tie.'} No emojis or headings.

Example, for another innings: "Kochi Kites rattle up 188/5, and most of the noise came from Raman with 74 off 39. Pawar kept pulling them back with 3 wickets. Pune Panthers need 189, so buckle up."`,
    user: `${f.score} ${f.ending}\nHighlights:\n${f.highlights.map((h, i) => `${i + 1}. ${h}`).join('\n')}`,
    schema: strings('text', 'first', 'second', 'third'), maxTokens: 400, timeoutMs,
  });
  const story = clean(text ?? '');
  if (summaryProblem(story, f)) return null;
  return { ...plainSummary(f), text: story, highlights: f.highlights.map((fact, i) => {
    const said = clean([first, second, third][i] ?? ''), count = said.split(' ').length, digits = (s: string) => (s.match(/\d+/g) ?? []).toSorted().join();
    const named = PLAYERS.filter((p) => new RegExp(`\\b${p}\\b`).test(fact)).every((p) => said.includes(p));
    return count >= 5 && count <= 18 && named && digits(said) === digits(fact) && !claimProblem(said, [fact]) ? said : fact;
  }) as Summary['highlights'] };
}
