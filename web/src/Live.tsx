import { Fragment, memo, useEffect, useRef } from 'react';
import type { Summary, Wrap } from '../../server/src/wrap.ts';
import type { LiveBall, State } from './feed';
import { byOver, kind, label, overs, plural, sameOver, short, sum } from './format';

const calm = matchMedia('(prefers-reduced-motion: reduce)');

export const Chip = ({ ball, pop }: { ball: LiveBall; pop?: boolean }) => <span className={`chip num ${kind(ball) && `c${kind(ball)}`} ${pop ? 'pop' : ''}`}>{short(ball)}</span>;
/** Empty places for the balls of this over still to come. */
export const Slots = ({ over }: { over: LiveBall[] }) => <>{Array.from({ length: 6 - over.filter((b) => !b.extra).length }, (_, i) => <i key={i} className="slot" />)}</>;
export const Stumps = () => <svg className="stumps" viewBox="0 0 64 60" aria-hidden="true"><path d="M16 58V14" /><path className="s2" d="M32 58V14" /><path d="M48 58V14" /><path className="b1" d="M17 9h12" /><path className="b2" d="M35 9h12" /></svg>;
export const Bat = () => <svg className="bat" viewBox="0 0 24 24" aria-hidden="true"><g transform="rotate(45 12 12)"><rect x="10.7" y="-2" width="2.6" height="9" rx="1.3" fill="#1b3a8f" /><path d="M8.5 9.5Q8.5 7 12 6.5Q15.5 7 15.5 9.5V23Q15.5 25.5 12 25.5Q8.5 25.5 8.5 23Z" fill="#d9973f" /></g></svg>;
const Leather = () => <svg className="bat" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#d8343c" /><path d="M9.5 2.5q4.5 9.5 0 19M14.5 2.5q-4.5 9.5 0 19" transform="rotate(35 12 12)" fill="none" stroke="#fff" strokeWidth="1.5" strokeDasharray="2.4 1.6" /></svg>;
/** A number that slides in when it changes. The new key makes React draw it again. */
const Num = ({ value, move }: { value: number; move: boolean }) => <span key={value} className={move ? 'bump' : ''}>{value}</span>;

function Orb({ ball, reviewing, move }: { ball: LiveBall | undefined; reviewing: boolean; move: boolean }) {
  if (reviewing) return <div className="orb" aria-hidden="true"><div className="stage"><div className="disc drs">DRS</div></div><span className="lbl">Reviewing</span></div>;
  if (!ball) return <div className="orb" />;
  const k = kind(ball);
  return (
    <div key={ball.seq} className={`orb ${k && `is${k}`} ${move ? 'play' : ''}`} aria-hidden="true">
      <div className="stage"><div className={`disc num ${k && `c${k}`} ${short(ball).length > 1 ? 'sm' : ''}`}>{short(ball)}</div>{k === 'W' && <Stumps />}<i className="leather" /></div>
      <span className="lbl">{ball.detail.speed} km/h</span>
    </div>
  );
}

/** Colour sweep for a four, six or wicket, with a shake for a wicket and sparks for a six. The score never waits for it. */
function celebrate(card: HTMLElement, fx: HTMLElement, k: string) {
  if (calm.matches) return;
  const add = (cls: string, css: string, frames: Keyframe[], options: KeyframeAnimationOptions) => {
    const el = document.createElement('i');
    el.className = cls;
    el.style.cssText = css;
    fx.append(el);
    el.animate(frames, { fill: 'backwards', easing: 'ease-out', ...options }).onfinish = () => el.remove();
  };
  add('wash', `background:var(--${k === 'W' ? 'wk' : k === '6' ? 'six' : 'four'})`, [{ transform: 'translateX(-140%) skewX(-16deg)' }, { transform: 'translateX(340%) skewX(-16deg)' }], { duration: 750, easing: 'ease-in-out', delay: k === 'W' ? 850 : 360 });
  if (k === 'W') card.animate([0, -7, 6, -4, 3, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 380, delay: 380 });
  if (k === '6') for (let i = 0; i < 16; i++) {
    const turn = i / 16 * Math.PI * 2, far = 60 + Math.random() * 55;
    add('bit', `right:58px;top:90px;background:${i % 2 ? '#fff' : 'var(--six)'}`, [{ transform: 'none', opacity: 1 }, { transform: `translate(${Math.cos(turn) * far}px, ${Math.sin(turn) * far}px) rotate(400deg)`, opacity: 0 }], { duration: 850, delay: 480 });
  }
}

/** The facts worth a second look: figures that belong together, then the result. At most two, or nothing would stand out. */
const HOT = [/\bback-to-back boundaries/i, /\bneeds? \d+(?: more)?(?: runs?)?(?: to win)?(?: (?:from|off) (?:just |only |the last )?\d+(?: balls?)?)?/i, /\b\d+ (?:off|from) (?:just |only )?\d+(?: balls?)?/i, /\b\d+\/\d+/, /\b\w+ (?:dot balls|boundaries|wickets)(?: in a row)?/i, /\b(?:fifty|hundred)\b/i,
  /\b(?:not out|run out|caught|bowled|lbw|four|six)\b/i, /\b(?:single|two runs|three runs|no-ball|wide|no run|dot ball)\b/i];
function Hot({ text }: { text: string }) {
  const found = HOT.flatMap((re) => { const m = re.exec(text); return m ? [{ from: m.index, to: m.index + m[0].length }] : []; });
  const kept: typeof found = [];
  for (const f of found) if (kept.length < 2 && kept.every((k) => f.to < k.from || f.from > k.to)) kept.push(f);
  let at = 0;
  return <>{kept.sort((x, y) => x.from - y.from).map((k) => { const plain = text.slice(at, k.from); at = k.to; return <Fragment key={k.from}>{plain}<b>{text.slice(k.from, k.to)}</b></Fragment>; })}{text.slice(at)}</>;
}

/** The balls that get a headline and bold facts: a wicket, a four, a six, a DRS review, or a batter reaching 50 or 100. */
const special = (b: LiveBall) => Boolean(kind(b) || b.review) || /\bto reach (?:50|100)\b|\breach(?:es|ed) (?:his |a )?(?:50|100|fifty|hundred|half-century|century)\b/i.test(b.commentary);
/** A special ball has a coloured headline above its words. Every other ball is plain text. Two commentators ("A: ... B: ...") get a line each. */
function Words({ ball }: { ball: LiveBall }) {
  const { commentary, headline } = ball, big = special(ball), said = /^A: .+ B: /.test(commentary) ? commentary.split(/ (?=[AB]: )/).map((s) => s.slice(3)) : [commentary];
  return <div className={`com ${kind(ball) && `k${kind(ball)}`}`}>{big && headline && <strong className="hl">{headline}</strong>}{said.map((text, i) => <p key={i}>{big ? <Hot text={text} /> : text}</p>)}</div>;
}

const Opening = ({ text }: { text: string }) => <li className="opening"><b>Before the first ball</b><p>{text}</p></li>;

/** The story of an innings that has ended, and its three highlights. */
export const Story = ({ summary: s, as: Tag = 'li' }: { summary: Summary; as?: 'li' | 'section' }) => (
  <Tag className="wrap story">
    <span className="tag">Innings summary</span>
    <h3>{s.team}</h3>
    <p className="tale">{s.text}</p>
    <ol aria-label="Three highlights">{s.highlights.map((h, i) => <li key={i}><span className="n num" aria-hidden="true">{i + 1}</span><span><Hot text={h} /></span></li>)}</ol>
  </Tag>
);

/** The end of a match: the result, both scores, the story and the player of the match. */
const MatchWrap = ({ wrap }: { wrap: Wrap }) => (
  <li className="wrap">
    <span className="tag">Match wrap</span>
    <h3>{wrap.result}</h3>
    {wrap.innings.map((s) => <p key={s.team} className={`side num ${s.team === wrap.winner ? 'won-it' : ''}`}><span>{s.team}</span><span>{s.runs}/{s.wickets} <small>({s.overs})</small></span></p>)}
    <p className="tale">{wrap.text}</p>
    <p className="star"><small>Player of the match</small><b>{wrap.best.name}</b><span>{wrap.best.did}</span></p>
  </li>
);

const Row = ({ ball: b, fresh }: { ball: LiveBall; fresh: boolean }) => (
  <li className={`ball ${fresh ? 'new' : ''}`}>
    <Chip ball={b} />
    <div>
      <div className="who num">{label(b)} &nbsp;{b.bowler} to {b.striker}{b.review && <> &nbsp;<b>DRS: {b.review === 'out' ? 'out' : 'not out'}</b></>}</div>
      <Words ball={b} />
    </div>
  </li>
);

interface OverProps { balls: LiveBall[]; open: boolean; ended: boolean; missed: boolean; fresh: boolean; marks: State['marks'] }
/** One over. The two newest always show every ball. The ones before them are one line each, and open with a tap. */
const Over = memo(function Over({ balls, open, ended, missed, fresh, marks }: OverProps) {
  const b = balls[0]!, wickets = balls.filter((x) => x.wicket).length, runs = plural(sum(balls), 'run');
  const rows = balls.map((x, i) => <Fragment key={x.seq}>{marks[x.seq] && <li className="gap num">{marks[x.seq]}</li>}{x.wrap && <MatchWrap wrap={x.wrap} />}{open && x.summary && <Story summary={x.summary} />}<Row ball={x} fresh={fresh && i === 0} /></Fragment>);
  if (open) return <>{ended && <li className="sum num"><span>End of over {b.over}</span><span>{runs}, {b.totalRuns}/{b.totalWickets}</span></li>}{rows}</>;
  return (
    <li className="past">
      <details>
        <summary className="num"><span><b>Over {b.over}</b><small>{runs}{wickets > 0 && `, ${plural(wickets, 'wicket')}`}{missed && <em>Missed</em>}</small></span><b>{b.totalRuns}/{b.totalWickets}</b></summary>
        <ul>{rows}</ul>
      </details>
    </li>
  );
}, (a, b) => a.balls.length === b.balls.length && a.balls[0] === b.balls[0] && a.open === b.open && a.ended === b.ended && a.missed === b.missed && a.fresh === b.fresh && a.marks === b.marks);

const ALWAYS_OPEN = 2;
function FeedList({ balls, marks, away, arrived, intro, lastWrap }: Pick<State, 'balls' | 'marks' | 'away' | 'arrived' | 'intro' | 'lastWrap'>) {
  const overs = byOver(balls), oldest = balls.at(-1)!;
  if (overs.length > ALWAYS_OPEN && (oldest.ball > 1)) overs.pop();   // we do not hold all of it yet
  return (
    <ul id="feed" aria-label="Commentary, newest ball first">
      {overs.map((over, i) => {
        const b = over[0]!, before = overs[i - 1]?.[0];
        return (
          <Fragment key={`${b.innings}-${b.over}`}>
            {before && before.innings !== b.innings && <><li className="sum num side"><span>{b.battingTeam}</span><span>{b.totalRuns}/{b.totalWickets}</span></li>{i >= ALWAYS_OPEN && b.summary && <Story summary={b.summary} />}</>}
            <Over balls={over} open={i < ALWAYS_OPEN} ended={i > 0 || (b.ball === 6 && !b.extra)} missed={away.some(([from, to]) => from <= b.seq && over.at(-1)!.seq <= to)} fresh={i === 0 && arrived !== null} marks={marks} />
          </Fragment>
        );
      })}
      {intro && <Opening text={intro.text} />}
      {lastWrap && <><li className="gap">The match before this one</li><MatchWrap wrap={lastWrap} />{lastWrap.summary && <Story summary={lastWrap.summary} />}</>}
    </ul>
  );
}

export function Live({ state, retry, onCardGone, openCard }: { state: State; retry: () => void; onCardGone: (gone: boolean) => void; openCard: () => void }) {
  const { match, balls, arrived, reviewing, status } = state;
  const card = useRef<HTMLDivElement>(null), fx = useRef<HTMLDivElement>(null);
  const last = balls[0], move = arrived !== null;
  useEffect(() => {
    if (last && arrived === 'live' && kind(last) && card.current && fx.current) celebrate(card.current, fx.current, kind(last));
  }, [last?.seq]);

  // Tells the app when the big score is scrolled away, so the small one can take over.
  const ready = Boolean(match) && status !== 'error';
  useEffect(() => {
    if (!card.current) return;
    const seen = new IntersectionObserver(([e]) => onCardGone(!e!.isIntersecting), { root: card.current.closest('main') });
    seen.observe(card.current);
    return () => { seen.disconnect(); onCardGone(false); };
  }, [ready]);

  if (status === 'error') return <div className="soon"><h1>Could not load the match</h1><p className="lead">Check your connection and try again.</p><button className="btn main" style={{ marginTop: 20 }} onClick={retry}>Try again</button></div>;
  if (!match) return <div role="status" aria-label="Loading score">{[20, 52, 150, 220].map((height) => <div key={height} className="sk" style={{ height, marginTop: 16 }} />)}</div>;

  const now = match.innings.at(-1)!, first = match.innings[0]!, second = match.innings.length === 2;
  const thisOver = last ? balls.filter((b) => sameOver(b, last)).reverse() : [];
  const bowler = now.bowlers.find((b) => b.name === last?.bowler);
  const rate = now.legalBalls ? (now.runs / now.legalBalls * 6).toFixed(2) : '0.00', need = first.runs + 1 - now.runs, left = 120 - now.legalBalls;
  const chasing = second && need > 0 && left > 0 && now.wickets < 10;
  const standing = !second || chasing ? '' : need <= 0 ? `${now.battingTeam} win` : need === 1 ? 'Match tied' : `${first.battingTeam} win`;
  return (
    <>
      <div className="card" ref={card}>
        <div className="fx" ref={fx} />
        <div className="state"><span className="pill"><i />{status === 'live' ? 'Live' : status === 'syncing' ? 'Catching up' : 'Paused'}</span><span className="dim">T20, {second ? 'second' : 'first'} innings</span></div>
        <h1 className="sr">{now.battingTeam} against {now.bowlingTeam}</h1>
        <div className="hero">
          <div>
            <b className="tm">{now.battingTeam}</b>
            <div className="score num"><div><Num value={now.runs} move={move} />/<Num value={now.wickets} move={move} /></div><small className="dim">{overs(now.legalBalls)} overs</small></div>
            <p className="status num">{chasing && <b>Need {need} off {left}</b>}{standing ? <b>{standing}</b> : <span className="dim"><abbr title="Run rate">R.R.</abbr> {rate}</span>}</p>
          </div>
          <Orb ball={last} reviewing={reviewing} move={move} />
        </div>
        <div className={`over ${move && thisOver.length === 1 ? 'fresh' : ''}`}>
          <p><span className="dim">Over {last?.over ?? 1}</span><span className="num">{plural(sum(thisOver), 'run')}</span></p>
          <div>
            {thisOver.map((b) => <Chip key={b.seq} ball={b} pop={move && b === last} />)}
            <Slots over={thisOver} />
          </div>
        </div>
        <div className="other dim num"><span>{now.bowlingTeam}</span><span>{second ? `${first.runs}/${first.wickets}` : 'Yet to bat'}</span></div>
      </div>
      <div className="duo num">
        <ul aria-label="Batting">
          {[now.batters[now.striker], now.batters[now.nonStriker]].map((b, i) => b && (
            <li key={b.name}><span className={i ? '' : 'strike'}>{b.name}{!i && <><Bat /><span className="sr"> on strike</span></>}</span><span aria-hidden="true"><b>{b.runs}</b> ({b.balls})</span><span className="sr">{b.runs} off {plural(b.balls, 'ball')}</span></li>
          ))}
        </ul>
        {bowler && <ul aria-label="Bowling"><li><span>{bowler.name}<Leather /></span><span aria-hidden="true"><b>{bowler.wickets}/{bowler.runs}</b> ({overs(bowler.balls)})</span><span className="sr">{plural(bowler.wickets, 'wicket')} for {bowler.runs} in {overs(bowler.balls)} overs</span></li></ul>}
      </div>
      <div className="fh"><h2>Ball by ball</h2><button className="more" onClick={openCard}>Full scorecard<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg></button></div>
      {balls.length ? <FeedList {...state} /> : <p className="empty">The first ball is on its way.</p>}
    </>
  );
}
