import type { Ball, Match } from '../scorer.ts';
import type { Conditions } from '../conditions.ts';
import { TEAMS } from '../teams.ts';
import type { Ask } from './llm.ts';
import { MOODS, type Story } from './story.ts';
import { STYLES, type Style } from './styles.ts';

export const surname = (name: string) => name.split(' ').at(-1)!;
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** Which side of the pitch, as seen by the batter. */
const sideOf = (position: string) => (/off|cover|point|third man/.test(position) ? 'off side' : 'leg side');
export const PLAYERS = TEAMS.flatMap((t) => t.players.map(surname));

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
  const at = `at ${d.position}${d.position ? ` on the ${sideOf(d.position)}` : ''}`;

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

/** The short version when no AI one passes the checks. */
export function shout(ball: Ball, story?: Story): string {
  // The big moments also say what they mean.
  if (story?.meaning && (ball.over === 20 || ball.wicket || ball.runsBat >= 4)) return `${shout(ball)} ${story.meaning}`;
  const batter = surname(ball.striker), start = ball.extra === 'no_ball' ? 'No-ball, and ' : '';
  if (ball.review === 'not_out') return 'Not out! The review saves him.';
  if (ball.wicket) return { bowled: 'Bowled! The stumps are hit!', lbw: 'Trapped in front! Out lbw!', caught: 'In the air, and caught!', 'caught behind': 'Edged, and caught behind!', 'run out': 'Run out by the throw!' }[ball.wicket] ?? `${batter} is out!`;
  if (ball.runsBat === 6) return start ? `${start}it goes for six!` : `Six! ${batter} clears the rope!`;
  if (ball.runsBat === 4) return start ? `${start}it goes for four!` : `Four! ${batter} finds the rope!`;
  if (ball.extra) return ball.extra === 'wide' ? 'Too far from the bat. Wide.' : ball.runsBat ? `${start}they run ${ball.runsBat}.` : 'No-ball.';
  return ball.runsBat ? ['A quick single.', 'Two runs, well run.', 'Three runs, great running.'][ball.runsBat - 1] ?? `They run ${ball.runsBat}.` : 'No run.';
}

const POSITIONS = ['deep mid-wicket', 'deep square leg', 'deep cover', 'deep point', 'mid-wicket', 'square leg', 'fine leg', 'third man', 'long-off', 'long-on', 'mid-off', 'mid-on', 'cover', 'point', 'slip', 'gully'];
const SHOTS = ['pull', 'cut', 'driv', 'flick', 'glanc', 'sweep', 'hook', 'scoop', 'slog', 'push', 'defen', 'edg'];
const BATTING = 'plays?|hits?|smash\\w*|driv\\w*|pull\\w*|cuts?|flick\\w*|glanc\\w*|sweeps?|slogs?|defends?|edges?|launch\\w*|lofts?|miss\\w*|swings?|punch\\w*|whips?|guides?|leaves?';
const BOWLING = 'bowls?|deliver\\w*|pitch\\w*|sends? down|spins?|fires? in|hurls?|beats?';
const FIELDING = 'fields?|catch\\w*|takes? the catch|throws?|holds? on|collects?|gathers?|stops?';
// Things small models add that nobody told them.
const UNKNOWN = /\b(crowd|fans?|stadium|weather|dew|sun|swing(?:s|ing)?|seam\w*|googly|doosra|slower|inswing\w*|outswing\w*|bouncer|full toss|hat-?trick|helmet|gloves?|debut|captain|umpire|career|season|partnership|partner|slips?|over the bowler|(?:next|last|final) over|power ?play|death overs|in a row|crease|another|consecutive|back-to-back|target|required|unbeaten|series|appeal\w*|roar\w*|silen\w*|histor\w*|(?:the|this) (?:pitch|surface|track|wicket)|toss|first ball|opening|movement|venue|free hit|waist|knee|dances?|repeats?|(?:right|left)[- ]hand\w*|off the mark|begins?|start(?:s|ed)?|(?:first|second|third|fourth|fifth) (?:review|six|four|wicket|ball|time|boundary))\b/gi;
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

/** What is wrong with a line, or null when it only says what the description says. The short version may leave out names and small facts, but not say anything untrue. */
export function problemWith(line: string, ball: Ball, truth: string, short = false, words = ''): string | null {
  // Harmless words that look like a shot, a length or the wickets.
  let text = line.replace(/\bcuts? (it|this|that|the ball) off\b/gi, 'stops it').replace(/\b(down the pitch|out of this world|closing out|close this out|out of the deal|at this point|every single (?=ball|delivery|run)|(?:push\w*|runs?) hard (?=for)|out there|(?:time|overs|balls) (?:is |are )?run(?:s|ning)? out|driver's seat|pushing(?= (?:Mumbai|Chennai|the score)))\b/gi, '').replace(/\bfull (advantage|face|control|power)\b/gi, '$1').replace(/\bswings (and|but) misses\b/gi, 'misses');
  if (ball.runsBat < 4) text = text.replace(/\b(needs?|wants?|find|finding|looking for) (a|the|that|another) boundary\b/gi, '$1 more');   // wishing for one is not claiming one
  if (truth.includes('beats the bat') || truth.includes('misses it')) text = text.replace(/\b(past|beats) (the|his|\w+'s) (outside |inside )?edge\b/gi, '$1');
  if (truth.includes('wicketkeeper')) text = text.replace(/\bbehind the stumps\b/gi, 'behind');
  const count = text.trim().split(/\s+/).length;
  if (short ? count > 18 || !/[a-z]/i.test(text) : count < 12 || count > 80) return `length ${count}`;
  if (/[^\x20-\x7e]/.test(text)) return 'odd characters';
  if (short && /\bend of|\bends? (the|over)\b/i.test(text) && !/\b(dot|no run|defen\w+|single|two|three|four|six|wide|no-ball|out|caught|bowled|lbw)\b/i.test(text)) return 'does not say what happened';   // the feed marks the end of an over already
  const low = text.toLowerCase().replaceAll('midwicket', 'mid-wicket'), facts = truth.toLowerCase();

  const numbers = new Set<string>(facts.match(/\d+/g));
  for (const [n] of low.matchAll(/\d+/g)) if (!numbers.has(n)) return `number ${n}`;
  for (const [i, word] of ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'].entries()) if (new RegExp(`\\b${word}\\b`).test(low) && !numbers.has(String(i + 2)) && !facts.includes(word)) return `number ${word}`;
  if (/\b(twenty|thirty|forty|sixty|seventy|eighty|ninety|\w+teen|zero|nought)\b/.test(low)) return 'number in words';
  if (/\b(fifty|half-century|hundred|century|ton)\b/.test(low) && !facts.includes('reaches')) return 'milestone';
  if (/\bduck\b/.test(low) && !facts.includes('for 0 off') || /\bgolden\b/.test(low) && !facts.includes('for 0 off 1 ball')) return 'false duck';
  // Words such as "pressure" or "last over" are fine only when the story of the match says so.
  for (const [word] of low.replace(/swings? (at|his|the bat|hard)/, '').matchAll(UNKNOWN)) if (!`${facts} ${words}`.replaceAll('powerplay', 'powerplay power play').includes(word)) return `not in the data: ${word}`;
  // "34 off 22" or "need 12 from 8": the two numbers must belong together.
  const pairs = (s: string) => [...s.matchAll(/\b(\d+)(?:\/| (?:[a-z]+ ){0,4}(?:off|from) (?:the last |just |only )?)(\d+)\b/g)].map((m) => `${m[1]} ${m[2]}`), truePairs = pairs(facts);
  for (const pair of pairs(low)) if (!truePairs.includes(pair)) return `numbers ${pair}`;

  const overWord = /\b(\w+) over\b/.exec(low)?.[1] ?? '';
  if (ORDINALS.includes(overWord) && ORDINALS.indexOf(overWord) + 1 !== ball.over) return 'wrong over';

  // Only the players in this ball, each doing their own job.
  const batter = surname(ball.striker), bowler = surname(ball.bowler), fielder = ball.detail.fielder ? surname(ball.detail.fielder) : null;
  const does = (who: string, what: string) => new RegExp(`\\b${who}(?: \\w+ly)? (?:${what})\\b`, 'i').test(text);
  for (const p of PLAYERS) if (![batter, bowler, fielder].includes(p) && new RegExp(`\\b${p}\\b`, 'i').test(text)) return `player ${p}`;
  if (!short && ball.wicket && !text.includes(batter)) return 'batter not named';   // the feed shows both names above every ball
  if (does(bowler, BATTING.replace('|miss\\w*', '').replace('|hits?', '')) || does(batter, BOWLING) || does(batter, FIELDING)) return 'roles swapped';
  if (fielder && fielder !== bowler && (does(fielder, BATTING) || does(fielder, BOWLING))) return 'roles swapped';
  if (!short && ball.wicket?.startsWith('caught') && (!fielder || !text.includes(fielder))) return 'catcher not named';

  let rest = low, known = facts;
  for (const p of POSITIONS) {
    if (!new RegExp(`\\b${p}\\b`).test(rest)) continue;
    if (!known.includes(p)) return `position ${p}`;
    rest = rest.replaceAll(p, ' ');
    known = known.replaceAll(p, p.startsWith('deep ') ? p : ' ');
  }
  for (const s of SHOTS) if (new RegExp(`\\b${s}`).test(rest) && !facts.includes(s) && !(s === 'push' && facts.includes('defends'))) return `shot ${s}`;
  for (const l of ['yorker', 'full', 'short', 'good length', 'back of a length']) if (new RegExp(`\\b${l}\\b`).test(rest) && !facts.includes(l)) return `length ${l}`;

  const spinner = ball.detail.style.endsWith('spin');
  if (spinner ? /\b(fast|pace|quick (ball|delivery)|rapid|thunderbolt)\b/.test(rest) : /\b(spin\w*|turn\w*|flight\w*)\b/.test(rest)) return 'wrong kind of bowler';
  if (/\b(catch\w*|caught)\b/.test(rest) && !facts.includes('catch')) return 'false catch';
  if (/\bstump(s|ed|ing)?\b/.test(rest) && !facts.includes('stump')) return 'stumps';
  if (/\bstump(ed|ing)\b/.test(rest) || /\bstumps (the )?\w+/.test(rest) && does(fielder ?? '-', 'stumps')) return 'false stumping';
  if (/\bpads?\b/.test(rest) && !facts.includes('pad')) return 'pads';
  for (const side of ['leg side', 'off side', 'outside off', 'middle stump', 'off stump']) if (rest.includes(side) && !facts.includes(side)) return `line ${side}`;
  if (fielder && ball.runsBat && does(fielder, '(?:only )?(?:takes?|manages?|claims?|gets?|scores?|adds?|runs?|returns?|picks? up) (?:a |an |one|two|three|[123]|just|only|quick|easy|the )')) return 'fielder scores';

  // The result must be there, and no other result may be. Runs of a whole over are not the result.
  rest = rest.replace(/\b\w+ runs?(?: (?:have )?(?:come|coming|added|taken))? (?=(?:from|off|in) (?:it|this over|the over)|this over|already|added)|\b(?:by|of) \w+ runs?\b|\b\w+ dots?\b/g, ' ');
  const says = (re: RegExp) => re.test(rest);
  if (says(/\bfours?\b/) !== (ball.runsBat === 4) && !(short && ball.runsBat === 4 && says(/\b(boundary|rope|fence)\b/))) return 'four';
  if (says(/\b(six|sixes|maximum)\b/) !== (ball.runsBat === 6)) return 'six';
  if (says(/\b(boundary|rope)\b/) && ball.runsBat < 4) return 'boundary';
  if (says(/\bwides?\b/) !== (ball.extra === 'wide')) return 'wide';
  if (says(/\bno[- ]ball\b/) !== (ball.extra === 'no_ball')) return 'no-ball';
  if (says(/\b(singles?|one run|a run|1 run)\b/) && ball.runsBat !== 1 && ball.wicket !== 'run out') return 'single';
  if (says(/\b(two runs|2 runs|couple)\b/) && ball.runsBat !== 2) return 'two';
  if (says(/\b(three runs|3 runs)\b/) && ball.runsBat !== 3) return 'three';
  if (!short && ball.runsBat >= 1 && ball.runsBat <= 3 && !says([/x/, /\b(single|one|1)\b/, /\b(two|2|couple|brace)\b/, /\b(three|3)\b/][ball.runsBat]!)) return 'runs missing';
  const notOut = says(short ? /\b(not out|survives|saved)\b/ : /\b(not out|survives)\b/);
  if (notOut !== (ball.review === 'not_out')) return 'not out';
  const out = /\b(out|wicket|gone|departs?|dismissed|bowled|lbw|leg before|caught|catch)\b/;
  if (ball.wicket ? !says(out) : !notOut && out.test(rest.replace(/\b(find\w*|seek\w*|reach\w*|race\w*|stretch\w*|point\w*|bowled by|wide out|out to|out in|out at)( out)?\b/g, ' '))) return ball.wicket ? 'wicket missing' : 'false wicket';
  const review = says(/\b(review\w*|drs)\b/);
  if (ball.review ? !short && !review : review) return 'review';
  if (/\b(won|wins?|winning|victory)\b/.test(facts.includes('to win') ? rest.replace(/\b(to win|(closer to|towards?|until|near) (the|a|their) (\w+ )?(win|victory))\b/g, '') : rest) && !facts.includes('win the match')) return 'false win';

  // Detailed is radio: someone who cannot see the ball needs its speed and where it went.
  const { speed, position } = ball.detail;
  const said = (p: string) => low.includes(p) || (p === 'wicketkeeper' ? /\b(keeper|behind)\b/.test(low) || Boolean(fielder && text.includes(fielder)) : p.endsWith('cover') && low.includes('covers'));
  if (!short && !low.includes(String(speed))) return 'speed not told';
  if (!short && position && facts.includes(position) && !said(position)) return 'position not told';
  if (!short && ((line.match(/[.!?](?= |$)/g) ?? []).length < 2 || /\bleaving\b.*\bneed/.test(low))) return 'one long sentence';
  return null;
}

const SYSTEM = `You are commentating on a cricket match, in simple English and the present tense. You tell the story of the match, not only of the shot.
You get a true description of each ball. In brackets are the style to tell it in and the mood of the match. After the ball itself come one to three sentences about the match and what this ball means for it. For each ball write:

- detailed: RADIO. The listener cannot see anything, so paint the picture in 25 to 55 words. Always give the bowler, the batter, the speed in km/h, the kind of ball, the shot, the fielding position and side it went to, and the result. Talk like a radio host: at least three sentences, some short, some longer. Never put it all in one long sentence. Finish with what the ball means for the match, with feeling and in your own words.
- iconic: LIVE TV. The viewer has just seen the ball, so do not describe it all. In one line of 4 to 16 words react to it and say what it means, as a friend on the sofa who knows cricket would. No speed, no fielding position, no list of numbers. The result must still be clear.

Moods, and how you sound:
${Object.entries(MOODS).map(([name, how]) => `- ${name}: ${how}`).join('\n')}

Styles for detailed:
${Object.entries(STYLES).map(([name, how]) => `- ${name}: ${how}`).join('\n')}

Rules for both:
- Never change a fact or swap people. Add nothing new: no other players, numbers, crowd, appeals, umpires, sounds, weather, pitch, swing, body movements, plans or what happened on other balls. The match facts you are given are the only ones you know. Speak of the last over, the powerplay or the chase only when they are given.
- Say "four", "six", "wide", "no-ball" or how the batter is out. For runs say "single", "two runs" or "three runs". Never use those words for anything else. Runs still needed are in digits, such as "need 4 more".
- If there is a catch, name the catcher in detailed. If there is a DRS review, detailed says "review" or "DRS", and both say "not out" or "out" as given.
- Runs belong to the batter, never to the fielder. Keep numbers in digits and together as given, such as "31 off 22". A fast or medium pace bowler does not spin the ball.
- Give the chase numbers only when they are given to you, and never write "leaving them needing". The last match sentence is only a hint of the feeling: never repeat it, say it in a fresh way each time.
- Do not start or end two lines the same way. No emojis, headings, style or mood names.

Examples
Given: [analyst, last over] Siva bowls a full ball on off stump, fast at 141 km/h. Desai plays a straight drive, Bala fields at long-on on the leg side, and they take 1 run. It is the last over, so every run counts. Mumbai Monsoons need 7 more to win from 3 balls. They will take any run they can get now.
detailed: Siva goes full on off stump at 141 km/h, and Desai will take anything he can get now. He drives it straight, down to Bala at long-on on the leg side, and they run hard for the single. It is the last over, and Mumbai need 7 more from 3 balls.
iconic: Just a single, but in the last over every run is gold!
Given: [heartbreak, pressure] Naik bowls a short ball on middle stump, medium pace at 127 km/h. Raman plays a pull in the air and Rao takes the catch at deep mid-wicket on the leg side. Raman is out, caught, for 31 off 22 balls. The score is 88/4. That is 2 wickets in the last 12 balls. The batting side is in trouble.
detailed: Naik digs it in short on middle stump, 127 km/h, and Raman takes on the pull. Up it goes on the leg side, and Rao is waiting at deep mid-wicket. Caught! Raman has to go for 31, and with 2 wickets in the last 12 balls Chennai are wobbling at 88/4.
iconic: Oh, Raman has picked out the man! Caught, and Chennai are wobbling.

Return one item per ball, in the same order.`;

export const clean = (s: string) => s.replace(/\bfor ([46]) more\b(?! (?:runs|from|off))/g, 'for $1').replace(/\bfor ([46])(?=[ ,.!?]|$)(?! (?:runs|off|from|more|wickets))/g, (_, n) => `for ${n === '4' ? 'four' : 'six'}`).replace(/\s*[\u2013\u2014]\s*/g, ', ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010\u2011]/g, '-').replace(/\u2026/g, '...').replace(/\s+/g, ' ').replace(/^\d+\. |^\[[^\]]+\] /, '').trim();
export const strings = (...names: string[]) => ({ type: 'object', additionalProperties: false, required: names, properties: Object.fromEntries(names.map((n) => [n, { type: 'string' }])) });

export interface Lines { detailed: string; iconic: string }

export interface Item { ball: Ball; after: Match; style: Style; story: Story }

/** Both versions for a few balls, from one request. A line that says anything wrong is asked for again. Null means none passed. */
export async function writeCommentary(ask: Ask, items: Item[], tries = 4, onReject?: (why: string, text: string) => void, timeoutMs = 90_000): Promise<(Lines | null)[]> {
  const all = items.map(({ ball, after, style, story }) => ({ ball, style, story, truth: [describe(ball, after), story.facts, story.meaning].filter(Boolean).join(' '), lines: null as Lines | null }));
  for (let i = 0; i < tries; i++) {
    const todo = all.filter((x) => !x.lines);
    if (!todo.length) break;
    const { balls } = await ask<{ balls: Lines[] }>({
      system: SYSTEM,
      user: todo.map((x, k) => `${k + 1}. [${x.style}, ${x.story.mood}] ${x.truth}`).join('\n'),
      schema: { type: 'object', additionalProperties: false, required: ['balls'], properties: { balls: { type: 'array', items: strings('detailed', 'iconic'), minItems: todo.length, maxItems: todo.length } } },
      maxTokens: 180 * todo.length + 100,
      timeoutMs,
    });
    todo.forEach((x, k) => {
      const detailed = clean(balls[k]?.detailed ?? ''), iconic = clean(balls[k]?.iconic ?? '');
      const why = /^A: .+ B: ./.test(detailed) !== (x.style === 'voices') ? 'voices' : problemWith(detailed, x.ball, x.truth, false, x.story.words);
      if (why) return onReject?.(why, detailed);
      const whyShort = problemWith(iconic, x.ball, x.truth, true, x.story.words);
      if (whyShort) onReject?.(`iconic ${whyShort}`, iconic);
      x.lines = { detailed, iconic: whyShort ? shout(x.ball, x.story) : iconic };   // a good detailed line is not thrown away for a bad short one
    });
  }
  return all.map((x) => x.lines);
}

// ---- The opening of a match

/** The conditions in plain true sentences. It is all the AI is told, and the opening when the AI's does not pass. */
export function describeConditions(c: Conditions): string {
  const loser = TEAMS.find((t) => t.name !== c.tossWinner)!.name;
  return `Welcome to ${c.ground} in ${c.city}, where ${TEAMS[0].name} play ${TEAMS[1].name} in a T20 match. It is ${c.weather}. The pitch is ${c.pitch}. The boundaries are ${c.squareBoundary} metres square of the pitch and ${c.straightBoundary} metres straight. ${c.tossWinner} have won the toss and will ${c.tossDecision} first. ${loser} will ${c.tossDecision === 'bat' ? 'field' : 'bat'} first.`;
}

/** What is wrong with an opening, or null. */
export function openingProblem(text: string, c: Conditions): string | null {
  const count = text.split(/\s+/).length, low = text.toLowerCase(), facts = describeConditions(c).toLowerCase();
  if (count < 30 || count > 110) return `length ${count}`;
  if (/[^\x20-\x7e]/.test(text)) return 'odd characters';
  for (const [n] of low.matchAll(/\d+/g)) if (!facts.match(/\d+/g)!.includes(n)) return `number ${n}`;
  if (!text.includes(c.ground) || !TEAMS.every((t) => text.includes(surname(t.name)))) return 'ground or team not named';
  if (PLAYERS.some((p) => new RegExp(`\\b${p}\\b`).test(text))) return 'player named';
  for (const w of ['crowd', 'fans', 'packed', 'rain', 'dew', 'final', 'rival', 'last time', 'record', 'captain', 'night', 'afternoon', 'morning', 'grass', 'crack', 'spin', 'fast bowl', 'humid', 'breeze', 'cloud', 'clear', 'hot', 'cool', 'dry', 'flat', 'slow', 'green']) if (new RegExp(`\\b${w}`).test(low) && !facts.includes(w)) return `not in the data: ${w}`;
  const toss = text.split(/(?<=[.!?]) /).find((s) => /\btoss\b/i.test(s)) ?? '';
  const named = /\b(Monsoons|Comets)\b/.exec(toss)?.[0];
  if (named !== surname(c.tossWinner)) return 'toss winner';
  if (c.tossDecision === 'bat' ? !/\bbat/i.test(toss) || /\b(field|bowl)/i.test(toss) : !/\b(field|bowl)/i.test(toss)) return 'toss decision';
  return null;
}

export async function writeOpening(ask: Ask, c: Conditions, timeoutMs = 20_000): Promise<string | null> {
  const { text } = await ask<{ text: string }>({
    system: `Write the opening of a live cricket commentary: 4 or 5 short, warm sentences in simple English that welcome people, set the scene and build excitement.
Use only the facts you are given. Name the ground, the city and both teams, and cover the pitch, the weather, the boundaries and the toss. In the sentence about the toss, name only the team that won it and say what they chose. Add no other facts, such as crowds, players, history or predictions. Numbers in digits. No emojis or headings.`,
    user: describeConditions(c), schema: strings('text'), maxTokens: 400, timeoutMs,
  });
  const opening = clean(text ?? '');
  return openingProblem(opening, c) ? null : opening;
}
