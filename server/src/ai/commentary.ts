import type { Ball, Match } from '../scorer.ts';
import { TEAMS } from '../teams.ts';
import type { Ask } from './llm.ts';

export const surname = (name: string) => name.split(' ').at(-1)!;
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const PLAYERS = TEAMS.flatMap((t) => t.players.map(surname));

/**
 * What happened, in plain true sentences. This is all the AI is told about a ball,
 * and it is also the commentary when no AI line passes the checks.
 */
export function describe(ball: Ball, after: Match): string {
  const { detail: d } = ball, now = after.innings.at(-1)!;
  const batter = surname(ball.striker), bowler = surname(ball.bowler), fielder = d.fielder ? surname(d.fielder) : '';
  const { runs, balls } = now.batters.find((b) => b.name === ball.striker)!;
  const length = { yorker: 'a yorker', full: 'a full ball', short: 'a short ball', 'good length': 'a good length ball' }[d.length] ?? 'a ball back of a length';
  const s = [`${bowler} bowls ${length} ${d.line}, ${d.style} at ${d.speed} km/h.`];
  const at = `at ${d.position}`;

  if (ball.extra === 'no_ball') s.push('It is a no-ball.');
  if (ball.wicket === 'bowled') s.push(`${batter} misses it and the ball hits the stumps.`);
  else if (ball.wicket === 'lbw') s.push(`It hits ${batter} on the pad in front of the stumps.`);
  else if (ball.wicket === 'caught behind') s.push(`${batter} edges it and wicketkeeper ${fielder} takes the catch.`);
  else if (ball.wicket === 'caught') s.push(`${batter} plays a ${d.shot} in the air and ${fielder} takes the catch ${at}.`);
  else if (ball.wicket === 'run out') s.push(`${batter} plays a ${d.shot} and tries a quick single, but ${fielder} throws from ${d.position} and hits the stumps.`);
  else if (ball.extra === 'wide') s.push(`${batter} leaves it. It is a wide.`);
  else if (ball.runsBat === 6) s.push(`${batter} plays a ${d.shot} and the ball flies over the rope ${at} for six.`);
  else if (ball.runsBat === 4) s.push(`${batter} plays a ${d.shot} and the ball runs to the rope ${at} for four.`);
  else if (ball.runsBat) s.push(`${batter} plays a ${d.shot}, ${fielder} fields ${at}, and they take ${plural(ball.runsBat, 'run')}.`);
  else if (d.shot === 'defensive push') s.push(`${batter} defends it back to ${bowler}. No run.`);
  else if (d.shot) s.push(`${batter} plays a ${d.shot} straight to ${fielder} ${at}. No run.`);
  else if (ball.review) s.push(`It hits ${batter} on the pad. No run.`);
  else s.push(`It beats the bat of ${batter} and goes to wicketkeeper ${fielder}. No run.`);

  if (ball.review === 'out') s.push('The DRS review says out.');
  if (ball.review === 'not_out') s.push('The DRS review says not out, because the ball was missing the stumps.');
  if (ball.wicket) s.push(`${batter} is out, ${ball.wicket}, for ${runs} off ${plural(balls, 'ball')}. The score is ${ball.totalRuns}/${ball.totalWickets}.`);
  const mark = [50, 100].find((m) => runs >= m && runs - ball.runsBat < m);
  if (mark) s.push(`${batter} reaches ${mark}.`);
  if (after.innings.length === 2 && now.runs > after.innings[0]!.runs) s.push(`${ball.battingTeam} win the match.`);
  return s.join(' ');
}

const POSITIONS = ['deep mid-wicket', 'deep square leg', 'deep cover', 'deep point', 'mid-wicket', 'square leg', 'fine leg', 'third man', 'long-off', 'long-on', 'mid-off', 'mid-on', 'cover', 'point', 'slip', 'gully'];
const SHOTS = ['pull', 'cut', 'driv', 'flick', 'glanc', 'sweep', 'hook', 'scoop', 'slog', 'push', 'defen', 'edg'];
const BATTING = 'plays?|hits?|smash\\w*|driv\\w*|pull\\w*|cuts?|flick\\w*|glanc\\w*|sweeps?|slogs?|defends?|edges?|launch\\w*|lofts?|miss\\w*|swings?|punch\\w*|whips?|guides?|leaves?';
const BOWLING = 'bowls?|deliver\\w*|pitch\\w*|sends? down|spins?|fires? in|hurls?|beats?';
const FIELDING = 'fields?|catch\\w*|takes? the catch|throws?|holds? on|collects?|gathers?|stops?';
// Things small models add that nobody told them.
const UNKNOWN = /\b(crowd|fans?|stadium|weather|dew|sun|swing(?:s|ing)?|seam\w*|googly|doosra|slower|inswing\w*|outswing\w*|bouncer|full toss|hat-?trick|helmet|gloves?|debut|captain|umpire|career|season|partnership|partner|slips?|over the bowler|(?:this|the|an|next|last) over|another|again|consecutive|back-to-back|pressure|target|required|unbeaten|series)\b/i;

/** What is wrong with a line, or null when it only says what the description says. */
export function problemWith(text: string, ball: Ball, truth: string): string | null {
  const count = text.trim().split(/\s+/).length;
  if (count < 14 || count > 60) return `length ${count}`;
  if (/[^\x20-\x7e]/.test(text)) return 'odd characters';
  const low = text.toLowerCase().replaceAll('midwicket', 'mid-wicket'), facts = truth.toLowerCase();

  const numbers = new Set<string>(facts.match(/\d+/g));
  for (const [n] of low.matchAll(/\d+/g)) if (!numbers.has(n)) return `number ${n}`;
  for (const [i, word] of ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'].entries()) if (new RegExp(`\\b${word}\\b`).test(low) && !numbers.has(String(i + 2)) && !facts.includes(word)) return `number ${word}`;
  if (/\b(twenty|thirty|forty|sixty|seventy|eighty|ninety|\w+teen|zero|nought)\b/.test(low)) return 'number in words';
  if (/\b(fifty|half-century|hundred|century|ton)\b/.test(low) && !facts.includes('reaches')) return 'milestone';
  const unknown = UNKNOWN.exec(low.replace(/swings? (at|his|the bat|hard)/, ''));
  if (unknown) return `not in the data: ${unknown[0]}`;

  // Only the players in this ball, each doing their own job.
  const batter = surname(ball.striker), bowler = surname(ball.bowler), fielder = ball.detail.fielder ? surname(ball.detail.fielder) : null;
  const does = (who: string, what: string) => new RegExp(`\\b${who}(?: \\w+ly)? (?:${what})\\b`, 'i').test(text);
  for (const p of PLAYERS) if (![batter, bowler, fielder].includes(p) && new RegExp(`\\b${p}\\b`, 'i').test(text)) return `player ${p}`;
  if (!text.includes(batter) || !text.includes(bowler)) return 'batter or bowler not named';
  if (does(bowler, BATTING.replace('|miss\\w*', '').replace('|hits?', '')) || does(batter, BOWLING) || does(batter, FIELDING)) return 'roles swapped';
  if (fielder && fielder !== bowler && (does(fielder, BATTING) || does(fielder, BOWLING))) return 'roles swapped';
  if (ball.wicket?.startsWith('caught') && (!fielder || !text.includes(fielder))) return 'catcher not named';

  let rest = low, known = facts;
  for (const p of POSITIONS) {
    if (!new RegExp(`\\b${p}\\b`).test(rest)) continue;
    if (!known.includes(p)) return `position ${p}`;
    rest = rest.replaceAll(p, ' ');
    known = known.replaceAll(p, p.startsWith('deep ') ? p : ' ');
  }
  for (const s of SHOTS) if (new RegExp(`\\b${s}`).test(rest) && !facts.includes(s)) return `shot ${s}`;
  for (const l of ['yorker', 'full', 'short', 'good length', 'back of a length']) if (new RegExp(`\\b${l}\\b`).test(rest) && !facts.includes(l)) return `length ${l}`;

  const spinner = ball.detail.style.endsWith('spin');
  if (spinner ? /\b(fast|pace|quick (ball|delivery)|rapid|thunderbolt)\b/.test(rest) : /\b(spin\w*|turn\w*|flight\w*)\b/.test(rest)) return 'wrong kind of bowler';
  if (/\b(catch\w*|caught)\b/.test(rest) && !facts.includes('catch')) return 'false catch';
  if (/\bstump(s|ed|ing)?\b/.test(rest) && !facts.includes('stump')) return 'stumps';
  if (/\bstump(ed|ing)\b/.test(rest) || /\bstumps (the )?\w+/.test(rest) && does(fielder ?? '-', 'stumps')) return 'false stumping';
  if (/\bpads?\b/.test(rest) && !facts.includes('pad')) return 'pads';
  for (const side of ['leg side', 'outside off', 'middle stump', 'off stump']) if (rest.includes(side) && !facts.includes(side)) return `line ${side}`;
  if (fielder && ball.runsBat && does(fielder, '(?:only )?(?:takes?|manages?|claims?|gets?|scores?|adds?|runs?|returns?|picks? up) (?:a |an |one|two|three|[123]|just|only|quick|easy|the )')) return 'fielder scores';

  // The result must be there, and no other result may be.
  const says = (re: RegExp) => re.test(rest);
  if (says(/\bfours?\b/) !== (ball.runsBat === 4)) return 'four';
  if (says(/\b(six|sixes|maximum)\b/) !== (ball.runsBat === 6)) return 'six';
  if (says(/\b(boundary|rope)\b/) && ball.runsBat < 4) return 'boundary';
  if (says(/\bwides?\b/) !== (ball.extra === 'wide')) return 'wide';
  if (says(/\bno[- ]ball\b/) !== (ball.extra === 'no_ball')) return 'no-ball';
  if (says(/\b(singles?|one run|a run|1 run)\b/) && ball.runsBat !== 1 && ball.wicket !== 'run out') return 'single';
  if (says(/\b(two runs|2 runs|couple)\b/) && ball.runsBat !== 2) return 'two';
  if (says(/\b(three runs|3 runs)\b/) && ball.runsBat !== 3) return 'three';
  if (ball.runsBat >= 1 && ball.runsBat <= 3 && !says([/x/, /\b(single|one|1)\b/, /\b(two|2|couple|brace)\b/, /\b(three|3)\b/][ball.runsBat]!)) return 'runs missing';
  const notOut = says(/\b(not out|survives)\b/);
  if (notOut !== (ball.review === 'not_out')) return 'not out';
  const out = /\b(out|wicket|gone|departs?|dismissed|bowled|lbw|leg before|caught|catch)\b/;
  if (ball.wicket ? !says(out) : !notOut && out.test(rest.replace(/\b(find\w*|seek\w*|reach\w*|race\w*|stretch\w*|point\w*|bowled by|wide out|out to|out in|out at)( out)?\b/g, ' '))) return ball.wicket ? 'wicket missing' : 'false wicket';
  if (says(/\b(review\w*|drs)\b/) !== (ball.review !== null)) return 'review';
  if (says(/\b(won|wins?|winning|victory)\b/) && !facts.includes('win the match')) return 'false win';
  return null;
}

const SYSTEM = `You are a cricket commentator writing the text feed of a live score app.
You get a true, plain description of each ball. Rewrite each one as a lively line of 20 to 45 words, in simple English and the present tense.
- Keep every fact right: who bowled, who batted, who fielded or caught it, the shot, the fielding position and the result. Never swap people.
- Always name the bowler and the batter. If there is a catch, name the catcher and the position. Mention the kind of ball that was bowled.
- Add nothing new: no other players, numbers, crowd, weather, swing, pressure or what happened on other balls. You may judge the ball or shot in a few words, such as "lovely timing" or "poor ball".
- Runs belong to the batter, never to the fielder. Give speeds in digits. A fast or medium pace bowler does not spin the ball.
- Say "four", "six", "wide", "no-ball", "single", "two runs", "three runs", or how the batter is out, exactly as given. Mention DRS only if it is given.
- Vary how lines begin. No emojis, quotes or headings.

Example
Given: Siva bowls a short ball on middle stump, fast at 141 km/h. Desai plays a pull in the air and Bala takes the catch at deep mid-wicket. Desai is out, caught, for 31 off 22 balls. The score is 88/3.
Line: Short from Siva and quick at 141 km/h, Desai goes for the pull but cannot keep it down, and Bala takes the catch at deep mid-wicket. Desai is out, caught, for 31.

Return one line per ball, in the same order.`;

const clean = (s: string) => s.replace(/\s*[\u2013\u2014]\s*/g, ', ').replace(/[\u2018\u2019]/g, "'").replace(/[\u2010\u2011]/g, '-').replace(/\s+/g, ' ').trim();

/** AI lines for a few balls. A line that says anything wrong is asked for again. Null means none passed. */
export async function writeCommentary(ask: Ask, items: { ball: Ball; after: Match }[], tries = 4, onReject?: (why: string, text: string) => void, timeoutMs = 90_000): Promise<(string | null)[]> {
  const all = items.map(({ ball, after }) => ({ ball, truth: describe(ball, after), line: null as string | null }));
  for (let i = 0; i < tries; i++) {
    const todo = all.filter((x) => !x.line);
    if (!todo.length) break;
    const { lines } = await ask<{ lines: string[] }>({
      system: SYSTEM,
      user: todo.map((x, k) => `${k + 1}. ${x.truth}`).join('\n'),
      schema: { type: 'object', additionalProperties: false, required: ['lines'], properties: { lines: { type: 'array', items: { type: 'string' }, minItems: todo.length, maxItems: todo.length } } },
      maxTokens: 100 * todo.length + 100,
      timeoutMs,
    });
    todo.forEach((x, k) => {
      const line = clean(lines[k] ?? '').replace(/^\d+\. /, ''), why = problemWith(line, x.ball, x.truth);
      if (why) onReject?.(why, line);
      else x.line = line;
    });
  }
  return all.map((x) => x.line);
}
