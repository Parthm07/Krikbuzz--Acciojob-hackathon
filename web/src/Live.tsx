import { useEffect, useRef, useState } from 'react';
import type { Wrap } from '../../server/src/wrap.ts';
import type { LiveBall, State } from './feed';
import { kind, label, overs, plural, sameOver, short, sum, word } from './format';

const calm = matchMedia('(prefers-reduced-motion: reduce)');

export const Chip = ({ ball, pop }: { ball: LiveBall; pop?: boolean }) => <span className={`chip num ${kind(ball) && `c${kind(ball)}`} ${pop ? 'pop' : ''}`}>{short(ball)}</span>;
export const Stumps = () => <svg className="stumps" viewBox="0 0 64 60" aria-hidden="true"><path d="M16 58V14" /><path className="s2" d="M32 58V14" /><path d="M48 58V14" /><path className="b1" d="M17 9h12" /><path className="b2" d="M35 9h12" /></svg>;
export const Bat = () => <svg className="bat" viewBox="0 0 24 24" aria-hidden="true"><g transform="rotate(45 12 12)"><rect x="10.7" y="-2" width="2.6" height="9" rx="1.3" fill="#1b3a8f" /><path d="M8.5 9.5Q8.5 7 12 6.5Q15.5 7 15.5 9.5V23Q15.5 25.5 12 25.5Q8.5 25.5 8.5 23Z" fill="#d9973f" /></g></svg>;
/** A number that slides in when it changes. The new key makes React draw it again. */
const Num = ({ value, move }: { value: number; move: boolean }) => <span key={value} className={move ? 'bump' : ''}>{value}</span>;

function Orb({ ball, reviewing, move }: { ball: LiveBall | undefined; reviewing: boolean; move: boolean }) {
  if (reviewing) return <div className="orb" aria-hidden="true"><div className="stage"><div className="disc drs">DRS</div></div><span className="lbl">Reviewing</span></div>;
  if (!ball) return <div className="orb" />;
  const k = kind(ball);
  return (
    <div key={ball.seq} className={`orb ${k && `is${k}`} ${move ? 'play' : ''}`} aria-hidden="true">
      <div className="stage"><div className={`disc num ${k && `c${k}`} ${short(ball).length > 1 ? 'sm' : ''}`}>{short(ball)}</div>{k === 'W' && <Stumps />}<i className="leather" /></div>
      <span className="lbl">{word(ball)}</span>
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

type Version = 'detailed' | 'iconic';
const KEY = 'commentary';
/** Detailed or iconic commentary. The choice is remembered on this phone. */
function useVersion() {
  const [version, setVersion] = useState<Version>(() => { try { return localStorage.getItem(KEY) === 'iconic' ? 'iconic' : 'detailed'; } catch { return 'detailed'; } });
  return [version, (v: Version) => { setVersion(v); try { localStorage.setItem(KEY, v); } catch { /* private mode: it lasts until the page is closed */ } }] as const;
}

/** Two commentators ("A: ... B: ...") get a line each. */
function Words({ ball, version }: { ball: LiveBall; version: Version }) {
  if (version === 'iconic' && ball.iconic) return <div className="com iconic">{ball.iconic}</div>;
  if (!/^A: .+ B: /.test(ball.commentary)) return <div className="com">{ball.commentary}</div>;
  return <div className="com">{ball.commentary.split(/ (?=[AB]: )/).map((said, i) => <p key={i} className="said">{said.slice(3)}</p>)}</div>;
}

const Opening = ({ text }: { text: string }) => <li className="opening"><b>Before the first ball</b><p>{text}</p></li>;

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

function FeedList({ balls, marks, arrived, intro, lastWrap, version }: Pick<State, 'balls' | 'marks' | 'arrived' | 'intro' | 'lastWrap'> & { version: Version }) {
  const oldest = balls.at(-1);
  return (
    <ul id="feed">
      {balls.flatMap((b, i) => {
        const newer = balls[i - 1], rows = [];
        const ended = newer ? !sameOver(newer, b) : b.ball === 6 && !b.extra;
        const whole = oldest && (!sameOver(oldest, b) || (oldest.ball === 1 && oldest.over === b.over));   // we may not hold all of the oldest over
        if (marks[b.seq]) rows.push(<li key={`m${b.seq}`} className="gap num">{marks[b.seq]}</li>);
        if (b.wrap) rows.push(<MatchWrap key={`w${b.seq}`} wrap={b.wrap} />);
        if (ended && whole) rows.push(<li key={`s${b.seq}`} className="sum num"><span>End of over {b.over}</span><span>{plural(sum(balls.filter((x) => sameOver(x, b))), 'run')}, {b.totalRuns}/{b.totalWickets}</span></li>);
        rows.push(
          <li key={b.seq} className={`ball ${i === 0 && arrived ? 'new' : ''}`}>
            <Chip ball={b} />
            <div>
              <div className="who num">{label(b)} &nbsp;{b.bowler} to {b.striker}{b.review && <> &nbsp;<b>DRS: {b.review === 'out' ? 'out' : 'not out'}</b></>}</div>
              <Words ball={b} version={version} />
            </div>
          </li>);
        if (b.intro && version === 'detailed') rows.push(<Opening key={`o${b.seq}`} text={b.intro.text} />);
        return rows;
      })}
      {/* Someone who joined late does not have ball 1, so the opening closes their feed. */}
      {intro && version === 'detailed' && !balls.some((b) => b.intro) && <Opening text={intro.text} />}
      {lastWrap && !balls.some((b) => b.wrap) && <MatchWrap wrap={lastWrap} />}
    </ul>
  );
}

export function Live({ state, retry, onCardGone, openCard }: { state: State; retry: () => void; onCardGone: (gone: boolean) => void; openCard: () => void }) {
  const { match, balls, arrived, reviewing, status } = state, [version, setVersion] = useVersion();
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
  if (!match) return <div aria-label="Loading score">{[20, 52, 150, 220].map((height) => <div key={height} className="sk" style={{ height, marginTop: 16 }} />)}</div>;

  const now = match.innings.at(-1)!, first = match.innings[0]!, second = match.innings.length === 2;
  const thisOver = last ? balls.filter((b) => sameOver(b, last)).reverse() : [];
  const bowler = now.bowlers.find((b) => b.name === last?.bowler);
  const rate = now.legalBalls ? (now.runs / now.legalBalls * 6).toFixed(2) : '0.00', need = first.runs + 1 - now.runs, left = 120 - now.legalBalls;
  const standing = !second ? `Run rate ${rate}` : need <= 0 ? `${now.battingTeam} win` : left && now.wickets < 10 ? `Need ${need} from ${plural(left, 'ball')}. Run rate ${rate}` : need === 1 ? 'Match tied' : `${first.battingTeam} win`;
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
            <p className="status num">{standing}</p>
          </div>
          <Orb ball={last} reviewing={reviewing} move={move} />
        </div>
        <div className={`over ${move && thisOver.length === 1 ? 'fresh' : ''}`}>
          <p><span className="dim">Over {last?.over ?? 1}</span><span className="num">{plural(sum(thisOver), 'run')}</span></p>
          <div>
            {thisOver.map((b) => <Chip key={b.seq} ball={b} pop={move && b === last} />)}
            {Array.from({ length: 6 - thisOver.filter((b) => !b.extra).length }, (_, i) => <i key={i} className="slot" />)}
          </div>
        </div>
        <div className="other dim num"><span>{now.bowlingTeam}</span><span>{second ? `${first.runs}/${first.wickets}` : 'Yet to bat'}</span></div>
      </div>
      <table className="num">
        <thead><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th></tr></thead>
        <tbody>
          {[now.batters[now.striker], now.batters[now.nonStriker]].map((b, i) => b && (
            <tr key={b.name}><td className={i ? '' : 'strike'}>{b.name}{!i && <><Bat /><span className="sr"> on strike</span></>}</td><td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td></tr>
          ))}
        </tbody>
        <thead><tr><th>Bowler</th><th>O</th><th>R</th><th>W</th><th>Econ</th></tr></thead>
        <tbody>{bowler && <tr><td>{bowler.name}</td><td>{overs(bowler.balls)}</td><td>{bowler.runs}</td><td><b>{bowler.wickets}</b></td><td>{bowler.balls ? (bowler.runs / bowler.balls * 6).toFixed(1) : '0.0'}</td></tr>}</tbody>
      </table>
      <button className="btn line more" onClick={openCard}>Full scorecard</button>
      <div className="feedhead">
        <h2>Ball by ball</h2>
        <div className="seg" role="group" aria-label="Commentary">
          {(['detailed', 'iconic'] as const).map((v) => <button key={v} aria-pressed={v === version} onClick={() => setVersion(v)}>{v === 'detailed' ? 'Detailed' : 'Iconic'}</button>)}
        </div>
      </div>
      {balls.length ? <FeedList balls={balls} marks={state.marks} arrived={arrived} intro={state.intro} lastWrap={state.lastWrap} version={version} /> : <p className="empty">The first ball is on its way.</p>}
    </>
  );
}
