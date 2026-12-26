import type { Ball, Match } from '../scorer.ts';
import type { Conditions } from '../conditions.ts';
import { PLAYERS as SQUADS, strangeTeam } from '../teams.ts';
import type { Ask } from './llm.ts';
import { MOODS, type Story } from './story.ts';
import { STYLES, type Style } from './styles.ts';

export const surname = (name: string) => name.split(' ').at(-1)!;
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** Which side of the pitch, as seen by the batter. */
const sideOf = (position: string) => (/off|cover|point|third man/.test(position) ? 'off side' : 'leg side');
export const PLAYERS = SQUADS.flat().map(surname);

/**
 * What happened, in plain true sentences. This is all the AI is told about a ball,
 * and it is also the commentary when no AI line passes the checks.
 */
export function describe(ball: Ball, after: Match): string {
  const { detail: d } = ball, now = after.innings.at(-1)!;
  const batter = surname(ball.striker), bowler = surname(ball.bowler), fielder = d.fielder ? surname(d.fielder) : '';
  const { runs, balls } = now.batters.find((b) => b.name === ball.striker)!;
  const length = { yorker: 'a yorker', full: 'a full ball', short: 'a short ball', 'good length': 'a good length ball' }[d.length] ?? 'a ball back of a length';
  const s = [`${bowler} bowls ${length} ${d.line}, ${d.style}.`];
  const at = `at ${d.position}${d.position ? ` on the ${sideOf(d.position)}` : ''}`;

  if (ball.extra === 'no_ball') s.push('It is a no-ball.');
  if (ball.wicket === 'bowled') s.push(`${batter} misses it and the ball hits the stumps.`);
  else if (ball.wicket === 'lbw') s.push(`It hits ${batter} on the pad in front of the stumps.`);
  else if (ball.wicket === 'caught behind') s.push(`${batter} edges it and wicketkeeper ${fielder} takes the catch.`);
  else if (ball.wicket === 'caught') s.push(`${batter} plays a ${d.shot} in the air and ${fielder} takes the catch ${at}.`);
  else if (ball.wicket === 'run out') s.push(`${batter} plays a ${d.shot} and tries a quick single, but ${fielder} throws from ${d.position} and hits the stumps.`);
  else if (ball.extra === 'wide') s.push(`${batter} leaves it. It is a wide.`);
  else if (ball.runsBat === 6) s.push(`${batter} plays a ${d.shot} and ${choose(ball, ['the ball flies over the rope', 'the ball goes all the way', 'the ball sails high and far', 'it is a huge hit'])} ${at} for six.`);
  else if (ball.runsBat === 4) s.push(`${batter} plays a ${d.shot} and ${choose(ball, ['the ball runs to the rope', 'the ball races away', 'the ball beats the field', 'nobody can stop it'])} ${at} for four.`);
  else if (ball.runsBat) s.push(`${batter} plays a ${d.shot}, ${fielder} fields ${at}, and they take ${plural(ball.runsBat, 'run')}.`);
  else if (d.shot === 'defensive push') s.push(`${batter} defends it back to ${bowler}. No run.`);
  else if (d.shot) s.push(`${batter} plays a ${d.shot} straight to ${fielder} ${at}. No run.`);
  else if (ball.review) s.push(`It hits ${batter} on the pad. No run.`);
  else s.push(`It beats the bat of ${batter} and goes to wicketkeeper ${fielder}. No run.`);

  if (ball.extra === 'no_ball' && !ball.runsBat && !ball.wicket) s[s.length - 1] = s.at(-1)!.replace('No run.', 'Nothing off the bat, but the no-ball itself is an extra for the batting side.');   // "no run" would be wrong

  if (ball.review === 'out') s.push('The DRS review says out.');
  if (ball.review === 'not_out') s.push('The DRS review says not out, because the ball was missing the stumps.');
  if (ball.wicket) s.push(`${batter} is out, ${ball.wicket}, for ${runs} off ${plural(balls, 'ball')}. The score is ${ball.totalRuns}/${ball.totalWickets}.`);
  const mark = [50, 100].find((m) => runs >= m && runs - ball.runsBat < m);
  if (mark) s.push(`${batter} reaches ${mark}.`);
  if (after.innings.length === 2 && now.runs > after.innings[0]!.runs) s.push(`${ball.battingTeam} win the match.`);
  return s.join(' ');
}

/** The same ball always gets the same choice, but the next one gets another. */
const choose = <T>(ball: Ball, from: readonly T[]): T => from[(ball.over * 31 + ball.ball * 7 + ball.totalRuns * 3 + ball.innings) % from.length]!;

function shouts(ball: Ball): string[] {
  const batter = surname(ball.striker), bowler = surname(ball.bowler);
  if (ball.review === 'not_out') return ['Not out! The review saves him.', `Not out! ${batter} survives!`, 'DRS says not out!', 'Missing the stumps, not out!', `${batter} breathes again, not out!`];
  if (ball.wicket) return ({
    bowled: ['Bowled! The stumps are hit!', `Timber! ${batter} is bowled!`, `Right through ${batter}, bowled!`, 'Bowled him! What a ball!'],
    lbw: ['Trapped in front! Out lbw!', `Plumb! ${batter} is out lbw!`, 'On the pad, and out lbw!'],
    caught: ['In the air, and caught!', `Safe hands, and ${batter} is out!`, `Caught! ${batter} has to go!`, `${batter} finds the fielder, caught!`],
    'caught behind': ['Edged, and caught behind!', 'A thin edge, and caught behind!', `Caught behind! ${batter} has to go!`],
    'run out': ['Run out by the throw!', 'Run out! What a throw!', `Too slow! ${batter} is run out!`],
  } as Record<string, string[]>)[ball.wicket] ?? [`${batter} is out!`];
  if (ball.extra === 'no_ball') return ball.runsBat === 6 ? ['No-ball, and it goes for six!', 'A no-ball, and six on top of it!'] : ball.runsBat === 4 ? ['No-ball, and it goes for four!', 'A no-ball, and four on top of it!']
    : ball.runsBat ? [`No-ball, and they run ${ball.runsBat}`] : ['No-ball', `${bowler} oversteps, no-ball`, 'No-ball, a free run'];
  if (ball.extra) return ['Too far away, wide', 'Wide, and a free run', `${bowler} loses his line, wide`, 'That one strays wide', 'A gift for the batters, wide', `Wide, and ${batter} lets it go`];
  return {
    6: [`Six! ${batter} goes big!`, `${batter} sends it into orbit!`, `That is huge from ${batter}!`, 'Six all the way!', 'Up, up and over!', `${batter} flexes the muscles!`, `Maximum from ${batter}!`, 'That is a monster six!', `${bowler} can only look up!`, `Fetch that, says ${batter}!`, `${batter} lets it rip!`, `Six! ${batter} clears the rope!`],
    4: [`${batter} threads it for four!`, 'Four all the way!', `Pure timing from ${batter}!`, 'No stopping that one!', `${batter} cashes in!`, 'The fielders can only watch!', `${bowler} is made to pay!`, `Take a bow, ${batter}!`, 'Too good for the field!', `${batter} means business!`, 'That is a cracking four!', `Four! ${batter} finds the rope!`],
    3: ['Three runs, great running', 'They come back for three', `Three to ${batter}, hard work`],
    2: ['Two runs, well run', 'They hurry back for two', 'Good running, two runs', `${batter} comes back for two`, `Two to ${batter}`],
    1: ['A quick single', 'Just the one', 'An easy single', `${batter} keeps it moving`, `One to ${batter}`, 'They jog a single', `${batter} swaps ends`, 'A single, no fuss'],
    0: ['No run', 'Nothing doing', `${bowler} gives nothing away`, `${batter} has to wait`, 'All quiet', `${bowler} keeps it tight`, 'No run there', `Tight from ${bowler}`, `Good ball from ${bowler}`],
  }[ball.runsBat] ?? [`They run ${ball.runsBat}`];
}

/** The headline when no AI one passes the checks. It is not one of the recent headlines, unless all have been used. */
export function shout(ball: Ball, recent: Iterable<string> = []): string {
  const old = new Set([...recent].map((s) => s.toLowerCase())), all = shouts(ball), fresh = all.filter((s) => !old.has(s.toLowerCase()));
  return choose(ball, fresh.length ? fresh : all);
}

/** Nearly every saved four "races to the rope" and every six "flies over the rope". This puts it in other words, three times out of four. */
export function reword(line: string, ball: Ball): string {
  if (ball.runsBat < 4 || !/\b(four|six)\b/i.test(line) || ball.ball % 4 === 0) return line;
  return ball.runsBat === 4
    ? line.replace(/\b(?:races|runs|speeds|rushes|travels|goes|rolls)(?: away| off| quickly)?(?: all the way)? to the rope\b/, choose(ball, ['races away', 'beats the field', 'speeds away', 'beats everyone', 'leaves the fielders behind']))
      .replace(/\b(racing|running|speeding)(?: away)?(?: all the way)? to the rope\b/, '$1 away')
    : line.replace(/\b(?:flies|sails|soars|goes)(?: high| away)?(?: all the way)? over the rope\b|\bclears the rope\b/, choose(ball, ['goes all the way', 'sails into the distance', 'soars away', 'goes a long way']))
      .replace(/\b(flying|sailing|soaring)(?: high)?(?: all the way)? over the rope\b/, '$1 away');
}

/** Shortens a saved line to its first sentences. Leaving out the end of a true line keeps it true. */
export function brief(line: string, words = 32): string {
  const [first, ...rest] = line.replace(/\b[AB]: /g, '').split(/(?<=[.!?]) (?=[A-Z\d])/);
  let said = first!;
  for (const next of rest) {
    if (`${said} ${next}`.split(' ').length > words) break;
    said += ` ${next}`;
  }
  return said;
}

/** The app shows the speed beside the ball, so saved lines lose theirs. Null when the line does not read well without it. */
export function withoutSpeed(line: string): string | null {
  const said = line.replace(/ at \d+ km\/h/g, '').replace(/\b\d+ km\/h (?=(?:good|full|short|back|yorker|ball|delivery)\b)/g, '');
  return said.includes('km/h') ? null : said;
}

const POSITIONS = ['deep mid-wicket', 'deep square leg', 'deep cover', 'deep point', 'mid-wicket', 'square leg', 'fine leg', 'third man', 'long-off', 'long-on', 'mid-off', 'mid-on', 'cover', 'point', 'slip', 'gully'];
const SHOTS = ['pull', 'cut', 'driv', 'flick', 'glanc', 'sweep', 'hook', 'scoop', 'slog', 'push', 'defen', 'edg'];
const BATTING = 'plays?|hits?|smash\\w*|driv\\w*|pull\\w*|cuts?|flick\\w*|glanc\\w*|sweeps?|slogs?|defends?|edges?|launch\\w*|lofts?|miss\\w*|swings?|punch\\w*|whips?|guides?|leaves?';
const BOWLING = 'bowls?|deliver\\w*|pitch\\w*|sends? down|spins?|fires? in|hurls?|beats?';
const FIELDING = 'fields?|catch\\w*|takes? the catch|throws?|holds? on|collects?|gathers?|stops?';
// Things small models add that nobody told them.
const UNKNOWN = /\b(crowd|fans?|stadium|weather|dew|sun|swing(?:s|ing)?|seam\w*|googly|doosra|slower|inswing\w*|outswing\w*|bouncer|full toss|hat-?trick|helmet|gloves?|debut|captain|umpire|career|season|partnership|partner|slips?|over the bowler|(?:next|last|final) over|power ?play|death overs|in a row|crease|another|consecutive|back-to-back|target|required|unbeaten|series|appeal\w*|shouts?|roar\w*|silen\w*|histor\w*|(?:the|this) (?:pitch|surface|track|wicket)|toss|first ball|opening|movement|venue|free hit|next (?:ball|delivery)|waist|knee|dances?|repeats?|(?:right|left)[- ]hand\w*|off the mark|begins?|start(?:s|ed)?|(?:first|second|third|fourth|fifth) (?:review|six|four|wicket|ball|time|boundary))\b/gi;
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

/** What is wrong with a line (the headline and the text together), or null when it only says what the description says. It may leave out small facts, but not say anything untrue. */
export function problemWith(line: string, ball: Ball, truth: string, words = ''): string | null {
  // Harmless words that look like a shot, a length or the wickets.
  let text = line.replace(/\bcuts? (it|this|that|the ball) off\b/gi, 'stops it').replace(/\b(down the pitch|out of this world|closing out|close this out|out of the deal|at this point|every single (?=ball|delivery|run)|(?:push\w*|runs?) hard (?=for)|out there|(?:time|overs|balls) (?:is |are )?run(?:s|ning)? out|driver's seat|pushing(?= the score))\b/gi, '').replace(/\bpushing(?= [A-Z])/g, (word, at: number) => ([ball.battingTeam, ball.bowlingTeam].some((t) => line.slice(at).includes(`${word} ${t.split(' ')[0]}`)) ? '' : word)).replace(/\bfull (advantage|face|control|power)\b/gi, '$1').replace(/\bswings (and|but) misses\b/gi, 'misses').replace(/\bw[io]ns? (?=(?:this|that|the) (?:one|round|(?:\w+ )?(?:battle|duel))\b)/gi, 'takes ');
  if (ball.runsBat < 4) text = text.replace(/\b(needs?|wants?|find|finding|looking for) (a|the|that|another) boundary\b/gi, '$1 more');   // wishing for one is not claiming one
  if (truth.includes('beats the bat') || truth.includes('misses it')) text = text.replace(/\b(past|beats) (the|his|\w+'s) (outside |inside )?edge\b/gi, '$1');
  if (truth.includes('wicketkeeper')) text = text.replace(/\bbehind the stumps\b/gi, 'behind');
  if (/[^\x20-\x7e]/.test(text)) return 'odd characters';
  const stranger = strangeTeam(text, [ball.battingTeam, ball.bowlingTeam]);
  if (stranger) return `team ${stranger}`;
  const low = text.toLowerCase().replaceAll('midwicket', 'mid-wicket'), facts = truth.toLowerCase();

  if (/\b(km|kph|kmph|mph)\b/.test(low)) return 'speed';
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

  if ((ball.ball < 6 || ball.extra) && /\b(end|ends|ending|finish|finishes|close|closes) (of )?(the|this|his|an) over\b|\bover (ends|finishes|concludes)\b|\b(final|last) (\w+ )?(ball|delivery)\b/.test(low)) return 'the over has not ended';

  // Only the players in this ball, each doing their own job.
  const batter = surname(ball.striker), bowler = surname(ball.bowler), fielder = ball.detail.fielder ? surname(ball.detail.fielder) : null;
  const does = (who: string, what: string) => new RegExp(`\\b${who}(?: \\w+ly)? (?:${what})\\b`, 'i').test(text);
  for (const p of PLAYERS) if (![batter, bowler, fielder].includes(p) && new RegExp(`\\b${p}\\b`, 'i').test(text)) return `player ${p}`;
  if (ball.wicket && !text.includes(batter)) return 'batter not named';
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
  for (const s of SHOTS) if (new RegExp(`\\b${s}`).test(rest) && !facts.includes(s) && !(s === 'push' && facts.includes('defends'))) return `shot ${s}`;
  for (const l of ['yorker', 'full', 'short', 'good length', 'back of a length']) if (new RegExp(`\\b${l}\\b`).test(rest) && !facts.includes(l)) return `length ${l}`;

  const spinner = ball.detail.style.endsWith('spin');
  if (spinner ? /\b(fast (ball|bowl\w*|delivery|and|one)|quick (ball|delivery)|with pace|sheer pace|rapid|thunderbolt)\b/.test(rest) : /\b(spin\w*|turn\w* (in|away|past|back|sharp\w*|square)|flight\w*)\b/.test(rest)) return 'wrong kind of bowler';
  if (/\b(catch\w*|caught)\b/.test(rest) && !facts.includes('catch')) return 'false catch';
  if (/\bstump(s|ed|ing)?\b/.test(rest) && !facts.includes('stump')) return 'stumps';
  if (/\bstump(ed|ing)\b/.test(rest) || /\bstumps (the )?\w+/.test(rest) && does(fielder ?? '-', 'stumps')) return 'false stumping';
  if (/\bpads?\b/.test(rest) && !facts.includes('pad')) return 'pads';
  for (const side of ['leg side', 'off side', 'outside off', 'middle stump', 'off stump']) if (rest.includes(side) && !facts.includes(side)) return `line ${side}`;
  if (fielder && ball.runsBat && does(fielder, '(?:only )?(?:takes?|manages?|claims?|gets?|scores?|adds?|runs?|returns?|picks? up) (?:a |an |one|two|three|[123]|just|only|quick|easy|the )')) return 'fielder scores';

  // The result must be there, and no other result may be. Runs of a whole over are not the result.
  rest = rest.replace(/\b\w+ runs?(?: (?:have )?(?:come|coming|added|taken))? (?=(?:from|off|in) (?:it|this over|the over)|this over|already|added)|\b(?:by|of) \w+ runs?\b|\b\w+ dots?\b/g, ' ');
  const says = (re: RegExp) => re.test(rest);
  if (ball.extra && (/\b(no|without|zero) (?:\w+ ){0,2}runs?\b(?! (?:off|from) the bat)|\bnothing (?:added|for the batting side)\b|\bdot ball\b/).test(low)) return 'an extra is a run';
  if (ball.runsBat !== 6 && /\b(?:in|into|to) the (?:[\w-]+ ){0,3}stands\b/.test(low)) return 'only a six reaches the stands';
  if (!ball.wicket && !ball.review && /\b(?:hit|hits|hitting|rattles?|crash\w*|clips?|into) (?:the |his |into the )(?:\w+ )?stumps?\b/.test(low)) return 'the stumps were not hit';
  // "Three fours in a row" is wrong when one of them was a six.
  const row = /\b(?:back-to-back|consecutive|successive) (fours|sixes|maximums)\b|\b(fours|sixes|maximums) (?:in a row|on the trot|back-to-back)\b/.exec(low);
  if (row && !new RegExp(`(?:both|all) ${(row[1] ?? row[2]) === 'fours' ? 'fours' : 'sixes'}`).test(facts)) return 'fours and sixes mixed';
  // After 1 or 3 runs the batters have changed ends, except that a new over changes them back.
  if (/\b(?:keeps?|keeping|retains?|retaining|holds? on to) (?:the |his )?strike\b(?! (?:rotating|moving|turning|ticking))/.test(low) && (ball.runsBat % 2 === 1) !== (ball.ball === 6 && !ball.extra)) return 'strike';
  // Boundaries by two batters must not be given to one of them.
  if (facts.includes('for the team') && new RegExp(`\\b(?:back-to-back|in a row|consecutive|successive|another|again)\\b[^.!?]*\\bfor (?:him|${batter.toLowerCase()}|the (?:\\w+ )?(?:batter|batsman|man))\\b|\\b(?:he|${batter.toLowerCase()})\\b[^.!?]*\\b(?:back-to-back|in a row|again)\\b`).test(low)) return 'boundaries of two batters';
  if (says(/\bfours?\b/) !== (ball.runsBat === 4) && !(ball.runsBat === 4 && says(/\b(boundary|rope|fence)\b/))) return 'four';
  if (says(/\b(six|sixes|maximum)\b/) !== (ball.runsBat === 6)) return 'six';
  if (says(/\b(boundary|rope)\b/) && ball.runsBat < 4) return 'boundary';
  if (says(/\bwides?\b/) !== (ball.extra === 'wide')) return 'wide';
  if (says(/\bno[- ]ball\b/) !== (ball.extra === 'no_ball')) return 'no-ball';
  if (says(/\b(singles?|one run|a run|1 run)\b/) && ball.runsBat !== 1 && ball.wicket !== 'run out') return 'single';
  if (says(/\b(two runs|2 runs|couple)\b/) && ball.runsBat !== 2) return 'two';
  if (says(/\b(three runs|3 runs)\b/) && ball.runsBat !== 3) return 'three';
  if (ball.runsBat >= 1 && ball.runsBat <= 3 && !says([/x/, /\b(single|one|1)\b/, /\b(two|2|couple|brace)\b/, /\b(three|3)\b/][ball.runsBat]!)) return 'runs missing';
  const notOut = says(ball.review ? /\b(not out|survives|saved)\b/ : /\b(not out|survives)\b/);
  if (notOut !== (ball.review === 'not_out')) return 'not out';
  const out = /\b(out|wicket|gone|departs?|dismissed|bowled|lbw|leg before|caught|catch)\b/;
  if (ball.wicket ? !says(out) : !notOut && out.test(rest.replace(/\b(find\w*|seek\w*|reach\w*|race\w*|stretch\w*|point\w*|bowled by|wide out|out to|out in|out at)( out)?\b/g, ' '))) return ball.wicket ? 'wicket missing' : 'false wicket';
  const review = says(/\b(review\w*|drs)\b/);
  if (ball.review ? !review : review) return 'review';
  if (/\b(won|wins?|winning|victory)\b/.test(facts.includes('to win') ? rest.replace(/\b(to win|(closer to|towards?|until|near) (the|a|their) (\w+ )?(win|victory))\b/g, '') : rest) && !facts.includes('win the match')) return 'false win';
  return null;
}

/** A list of length, line, shot and fielder. All of it is true, and nobody enjoys reading it. */
export const isReport = (line: string) => /\b(?:bowls|delivers|fires|sends down|sends|hurls)\b[^.!?]*\b(?:length|yorker|full|short)\b[^.!?]*\b(?:plays|fields?|fielding|hits|defends|pulls|drives|cuts|flicks)\b|\bplays an? [^.!?]*\b(?:while|and) \w+ (?:fields|is fielding)\b|\bresulting in\b|\b\w+ fields (?:it )?at\b/i.test(line);
/** Remarks that fit any ball. One in a request is fine, but not one in every third line. */
const WORN = [/score ?(?:board)? (?:moving|ticking)|board (?:moving|ticking)/i, /rotat\w+ the strike/i, /\bin (?:great|fine|good) touch\b/i, /\bmomentum\b/i, /\bsteady progress\b/i, /\bpressure (?:is )?(?:building|mounting)|pressure on\b/i, /\btight\b/i];

const SYSTEM = `You write ball-by-ball commentary for a cricket app that people read on a phone, in simple English and the present tense. It must be quick to read and fun: catchy, lively, never a report.
You get a true description of each ball. In brackets are the style to tell it in and the mood of the match. After the ball itself come one to three sentences about the match and what this ball means for it. For each ball write:

- headline: 2 to 7 words, catchy, something a fan would repeat to a friend. Play with words, rhythm or the player's name. A different idea for every ball, never a plain label such as "A quick single" or "Dot ball".
- text: 10 to 26 words in one or two short sentences. Say what happened, with the one or two details that make this ball special, such as the shot, the place or what it means for the match. Leave the rest out. Do not repeat the headline.

Moods, and how you sound:
${Object.entries(MOODS).map(([name, how]) => `- ${name}: ${how}`).join('\n')}

Styles. Each must read differently from the others:
${Object.entries(STYLES).map(([name, how]) => `- ${name}: ${how}`).join('\n')}

Rules:
- Never change a fact or swap people. Add nothing new: no other players, numbers, crowd, appeals, umpires, sounds, weather, pitch, swing, body movements, plans or what happened on other balls. The match facts you are given are the only ones you know. Speak of the last over, the powerplay or the chase only when they are given.
- The result must be said once in the headline or the text: "four", "six", "wide", "no-ball", "single", "two runs", "three runs", no run, or how the batter is out. Never use those words for anything else, not even in a headline. Runs still needed are in digits, such as "need 4 more".
- For a wicket name the batter, and for a catch also the catcher. For a DRS review say "review" or "DRS", and "not out" or "out" as given.
- Runs belong to the batter, never to the fielder. Keep numbers in digits and together as given, such as "31 off 22". A fast or medium pace bowler does not spin the ball.
- Give the chase numbers only when they are given to you. The last match sentence is only a hint of the feeling: say it in a fresh way or leave it out.
- Never give the speed of the ball. The app shows it.
- Keep your words fresh. Never write a headline about the rope, such as "finds the rope" or "clears the rope", and use the word rope in at most one text out of four. Fours and sixes happen all the time, so tell each one in its own way.
- Write like a fan with a sharp eye, never like a report. Never list the length, line, shot and fielder one after another, and never write "bowls a good length ball", "plays a pull while Rao fields" or "resulting in no run". Begin with what is most interesting, not with the bowler every time, and give each line its own shape.
- No empty remarks that fit any ball, such as "keeping the scoreboard moving", "rotating the strike", "looking in great touch", "steady progress" or "keeping the pressure on". Say something about this very ball instead.
- A wide or a no-ball always gives the batting side a run, so never say "no run" about one.
- The app itself adds the batter's score, the runs needed and other figures after your text. Use a number only when it is the point of the line.
- Do not use the words crowd, start, next ball or off the mark.
- Say that the over ends only when you are told so. Only the text of the voices style has "A:" and "B:", never a headline.
- No emojis, no style or mood names, no asterisks.

Examples
Given: [roar, powerplay] Siva bowls a short ball on middle stump, fast. Desai plays a pull and the ball flies over the rope at deep mid-wicket on the leg side for six. Just what they want from the powerplay.
headline: Desai sends it into orbit!
text: Fast in, and even faster out. He pulls it over deep mid-wicket for six, and the powerplay is his playground.
Given: [question, building] Naik bowls a good length ball outside off, medium pace. It beats the bat of Raman and goes to wicketkeeper Rao. No run. The bowler will be happy with that.
headline: Where did that one go?
text: Straight past the bat of Raman and into the hands of Rao. No run, and Naik wins this little battle.
Given: [voices, last over] Siva bowls a full ball on off stump, fast. Desai plays a straight drive, Bala fields at long-on on the leg side, and they take 1 run. It is the last over, so every run counts. Pune Panthers need 7 more to win from 3 balls.
headline: Every run is gold now
text: A: Desai drives to long-on, just a single. B: And Pune still need 7 more from 3 balls!
Given: [humour, building] Naik bowls a short ball down the leg side, medium pace. Raman leaves it. It is a wide. It is a free run for the batting side.
headline: Raman says thank you very much.
text: Naik is in a giving mood today. That one goes down the leg side for a wide.
Given: [heartbreak, pressure] Naik bowls a short ball on middle stump, medium pace. Raman plays a pull in the air and Rao takes the catch at deep mid-wicket on the leg side. Raman is out, caught, for 31 off 22 balls. The score is 88/4. That is 2 wickets in the last 12 balls. The batting side is in trouble.
headline: Oh Raman, straight to the man!
text: He takes on the pull and Rao is waiting at deep mid-wicket. Caught for 31 off 22, and Pune are wobbling at 88/4.

Return one item per ball, in the same order.`;

export const clean = (s: string) => s.replace(/\bfor ([46]) more\b(?! (?:runs|from|off))/g, 'for $1').replace(/\bfor ([46])(?=[ ,.!?]|$)(?! (?:runs|off|from|more|wickets))/g, (_, n) => `for ${n === '4' ? 'four' : 'six'}`).replace(/\s*[\u2013\u2014]\s*/g, ', ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010\u2011]/g, '-').replace(/\u2026/g, '...').replace(/\s+/g, ' ').replace(/^\d+\. |^\[[^\]]+\] /, '').trim();
export const strings = (...names: string[]) => ({ type: 'object', additionalProperties: false, required: names, properties: Object.fromEntries(names.map((n) => [n, { type: 'string' }])) });

export interface Lines { headline: string; text: string }

export interface Item { ball: Ball; after: Match; style: Style; story: Story }

/** A headline and a line for a few balls, from one request. One that says anything wrong is asked for again. Null means none passed. */
export async function writeCommentary(ask: Ask, items: Item[], tries = 4, onReject?: (why: string, text: string) => void, timeoutMs = 90_000): Promise<(Lines | null)[]> {
  const all = items.map(({ ball, after, style, story }) => ({ ball, style, story, truth: [describe(ball, after), story.facts, story.meaning].filter(Boolean).join(' '), lines: null as Lines | null }));
  for (let i = 0; i < tries; i++) {
    const todo = all.filter((x) => !x.lines);
    if (!todo.length) break;
    const { balls } = await ask<{ balls: Lines[] }>({
      system: SYSTEM,
      user: todo.map((x, k) => `${k + 1}. [${x.style}, ${x.story.mood}] ${x.truth}`).join('\n'),
      schema: { type: 'object', additionalProperties: false, required: ['balls'], properties: { balls: { type: 'array', items: strings('headline', 'text'), minItems: todo.length, maxItems: todo.length } } },
      maxTokens: 110 * todo.length + 100,
      timeoutMs,
    });
    const worn = new Set(WORN.filter((re) => all.some((x) => x.lines && re.test(x.lines.text))));
    const used = new Set(all.flatMap((x) => (x.lines ? [x.lines.headline.toLowerCase()] : [])));
    todo.forEach((x, k) => {
      const headline = clean(balls[k]?.headline ?? '').replace(/(?<!\.)\.$/, ''), text = clean(balls[k]?.text ?? '');
      const words = (s: string) => s.split(' ').length;
      const check = (head: string) => problemWith(`${head}${/[.!?]$/.test(head) ? '' : '.'} ${text}`, x.ball, x.truth, x.story.words);
      const badText = words(text) < 6 || words(text) > 36 ? `length ${words(text)}` : /^A: .+ B: ./.test(text) !== (x.style === 'voices') ? 'voices' : isReport(text) ? 'reads like a report' : WORN.some((re) => worn.has(re) && re.test(text)) ? 'worn out words' : null;
      const badHeadline = !/[a-z]/i.test(headline) || /\b[AB]: /.test(headline) || words(headline) > 10 ? 'headline length' : /\bropes?\b/i.test(headline) ? 'worn out headline' : used.has(headline.toLowerCase()) ? 'headline used twice' : check(headline);
      if (!badText && !badHeadline) { x.lines = { headline, text }; used.add(headline.toLowerCase()); for (const re of WORN) if (re.test(text)) worn.add(re); return; }
      onReject?.(badText ?? badHeadline!, `${headline} | ${text}`);
      const spare = shout(x.ball, used);
      if (!badText && !check(spare)) { x.lines = { headline: spare, text }; used.add(spare.toLowerCase()); }   // a good line is not thrown away for a bad headline
    });
  }
  return all.map((x) => x.lines);
}

// ---- The opening of a match

/** The conditions in plain true sentences. It is all the AI is told, and the opening when the AI's does not pass. */
export function describeConditions(c: Conditions): string {
  const loser = c.teams.find((t) => t !== c.tossWinner)!;
  return `Welcome to ${c.ground} in ${c.city}, where ${c.teams[0]} play ${c.teams[1]} in a T20 match. It is ${c.weather}. The pitch is ${c.pitch}. The boundaries are ${c.squareBoundary} metres square of the pitch and ${c.straightBoundary} metres straight. ${c.tossWinner} have won the toss and will ${c.tossDecision} first. ${loser} will ${c.tossDecision === 'bat' ? 'field' : 'bat'} first.`;
}

/** What is wrong with an opening, or null. */
export function openingProblem(text: string, c: Conditions): string | null {
  const count = text.split(/\s+/).length, low = text.toLowerCase(), facts = describeConditions(c).toLowerCase();
  if (count < 30 || count > 110) return `length ${count}`;
  if (/[^\x20-\x7e]/.test(text)) return 'odd characters';
  for (const [n] of low.matchAll(/\d+/g)) if (!facts.match(/\d+/g)!.includes(n)) return `number ${n}`;
  if (!text.includes(c.ground) || !c.teams.every((t) => text.includes(surname(t))) || strangeTeam(text, c.teams)) return 'ground or team not named';
  if (PLAYERS.some((p) => new RegExp(`\\b${p}\\b`).test(text))) return 'player named';
  for (const w of ['crowd', 'fans', 'packed', 'rain', 'dew', 'final', 'rival', 'last time', 'record', 'captain', 'night', 'afternoon', 'morning', 'grass', 'crack', 'spin', 'fast bowl', 'humid', 'breeze', 'cloud', 'clear', 'hot', 'cool', 'dry', 'flat', 'slow', 'green']) if (new RegExp(`\\b${w}`).test(low) && !facts.includes(w)) return `not in the data: ${w}`;
  const toss = text.split(/(?<=[.!?]) /).find((s) => /\btoss\b/i.test(s)) ?? '';
  if (c.teams.map(surname).filter((t) => toss.includes(t)).join() !== surname(c.tossWinner)) return 'toss winner';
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
