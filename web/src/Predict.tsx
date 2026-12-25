import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BUCKETS, type Bucket } from '../../server/src/over-rules.ts';
import type { State } from './feed';
import { plural, sameOver, sum } from './format';
import { Stumps } from './Live';
import type { Pick, Predictions, Result } from './predictions';

const NAMES: Record<Bucket, string> = { '0-5': 'Quiet over', '6-10': 'Steady over', '11+': 'Big over' };
const RANGE: Record<Bucket, [number, number]> = { '0-5': [0, 5], '6-10': [6, 10], '11+': [11, 99] };
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const Failed = ({ retry }: { retry: () => void }) => <div className="soon"><h1>Could not load this</h1><p className="lead">Check your connection and try again.</p><button className="btn main" style={{ marginTop: 20 }} onClick={retry}>Try again</button></div>;
const Loading = ({ what }: { what: string }) => <div aria-label={`Loading ${what}`}>{[84, 260, 160].map((height) => <div key={height} className="sk" style={{ height, marginTop: 14 }} />)}</div>;

/** How the over I picked is going, ball by ball. */
function Track({ pick, state }: { pick: Pick; state: State }) {
  const last = state.balls[0]!, runs = sum(state.balls.filter((b) => sameOver(b, last))), [low, high] = RANGE[pick.bucket];
  const say = runs > high ? `Gone past ${pick.bucket}` : runs < low ? `Needs ${low - runs} more` : pick.bucket === '11+' ? 'You have it!' : 'On track, hold on!';
  return (
    <div className="track">
      <div className="row"><div><div className="dim">Runs in over {pick.over} so far</div><b>{say}</b></div><span className="big num">{runs}</span></div>
      <div className="zones num">{BUCKETS.map((b) => <span key={b} className={b === pick.bucket ? 'mine' : ''}>{b}</span>)}<u style={{ left: `${Math.min(97, (runs + 0.5) / 16 * 100)}%` }} /></div>
    </div>
  );
}

const Won = ({ pick, bowled }: { pick: Pick; bowled: boolean }) => (pick.points !== null ? <b className={`won p${pick.points}`}>+{pick.points}</b> : <span className="won">{bowled ? 'Not bowled' : 'Open'}</span>);

export function Predict({ p, state }: { p: Predictions; state: State }) {
  if (p.status === 'error') return <Failed retry={p.load} />;
  if (p.status === 'loading' || !p.next) return <Loading what="predictions" />;
  const { mine, next, me, split } = p, live = state.status === 'live', run = state.match!.run, last = state.balls[0]!;
  const place = next.run !== run ? 'over 1 of the next match' : next.innings !== last.innings ? 'over 1 of the next innings' : `over ${next.over}`;
  const total = split ? BUCKETS.reduce((n, b) => n + split[b], 0) : 0;
  const picks = p.picks.filter((x) => x.run >= run - (p.thisMatch ? 0 : 1));   // the last match's picks go when its table does
  return (
    <>
      <div className="me-card">
        <div className="stats num"><div><small>Your points</small><b>{me?.points ?? 0}</b></div><div><small>Your rank</small><b>{me ? `${me.rank} of ${p.table!.players}` : '-'}</b></div></div>
        <div className="chase"><i style={{ width: me ? `${me.next ? Math.max(4, me.points / (me.next.points + 1) * 100) : 100}%` : '0%' }} /></div>
        <p>{!me ? 'Everyone starts each match from 0. Pick an over to join in.' : me.next ? `${plural(me.next.points - me.points + 1, 'point')} to pass ${me.next.name}` : "You're in the lead. Stay there!"}</p>
      </div>
      <div className={`pick ${mine ? 'set' : live ? 'opened' : 'shut'}`} key={`${next.run}-${next.innings}-${next.over}`}>
        <div className="head num"><i /><div><b>{mine ? `You picked ${mine.bucket}` : live ? 'Picks are open' : 'Picks are paused'}</b><span>{mine ? `For ${place}` : live ? `Closes on the first ball of ${place}` : 'They open when you are back live'}</span></div></div>
        <div className="ask">
          <h1>How many runs in {place}?</h1>
          <div className="form num">{p.past.length ? <>Last overs {p.past.map((r, i) => <span key={i}>{r}</span>)}</> : 'First over of the innings'}</div>
          <div className="buckets num" role="group" aria-label="Runs in the over">
            {BUCKETS.map((b) => (
              <button key={b} className="bucket" aria-pressed={(mine?.bucket ?? p.sending) === b} disabled={Boolean(mine || p.sending) || !live} onClick={() => p.pick(b)}>
                {b}<small>{NAMES[b]}</small><em>{mine && split && total ? `${Math.round(split[b] / total * 100)}% of fans` : 'Win 10'}</em>
              </button>
            ))}
          </div>
          <p className={`note ${p.problem ? 'bad' : 'muted'}`} role="status">{p.problem ?? (mine ? 'Locked in. Good luck!' : "One option off still wins 3. You can't change it later.")}</p>
        </div>
      </div>
      {p.current && <Track pick={p.current} state={state} />}
      <h2>Your picks</h2>
      <ul className="rows num">
        {picks.map((x) => (
          <li key={`${x.run}-${x.innings}-${x.over}`}>
            <span className="grow">Over {x.over}<span className="muted">, {x.run > run ? 'next match' : x.run < run ? 'last match' : `innings ${x.innings}`}</span></span>
            <span className="muted">{x.bucket}{x.points !== null && `, got ${x.runs}`}</span>
            <Won pick={x} bowled={x.runs === null && (x.run < run || (x.run === run && x.innings < last.innings))} />
          </li>
        ))}
        {!picks.length && <li className="empty">Your picks will show here.</li>}
      </ul>
    </>
  );
}

/** Live standings. A row slides to its new place when the order changes. */
export function Ranks({ p, myId }: { p: Predictions; myId: string }) {
  const list = useRef<HTMLOListElement>(null), tops = useRef(new Map<string, number>());
  const rows = p.table?.leaderboard ?? [], { me } = p.table ?? {}, order = rows.map((r) => `${r.userId}${r.points}`).join();
  useLayoutEffect(() => {
    const now = new Map<string, number>();
    for (const li of list.current?.children ?? []) {
      const { offsetTop, dataset } = li as HTMLElement, was = tops.current.get(dataset.id!);
      now.set(dataset.id!, offsetTop);
      if (was !== undefined && was !== offsetTop && !calm.matches) li.animate([{ transform: `translateY(${was - offsetTop}px)` }, { transform: 'none' }], { duration: 450, easing: 'ease-out' });
    }
    tops.current = now;
  }, [order]);
  if (p.status === 'error') return <Failed retry={p.load} />;
  if (p.status === 'loading') return <Loading what="the leaderboard" />;
  const row = (r: typeof rows[number]) => <li key={r.userId} data-id={r.userId} className={r.userId === myId ? 'me' : ''}><span className="rank">{r.rank}</span><span className="grow">{r.name}{r.userId === myId && ' (you)'}</span><b>{r.points}</b></li>;
  return (
    <>
      <h1>Leaderboard</h1>
      <p className="lead">{p.thisMatch || !rows.length ? 'Updates after every over. Each match starts from 0.' : 'Final table of the last match. The new one starts with the first scored over.'}</p>
      <ol ref={list} className="rows num" style={{ marginTop: 14 }}>
        {rows.map(row)}
        {me && !rows.some((r) => r.userId === me.userId) && row(me)}
      </ol>
      {!rows.length && <p className="empty">Nobody has points yet. Predict the next over to be first.</p>}
    </>
  );
}

const WINS = [['🎉', 'Hurray!'], ['🥳', 'You called it!'], ['🎯', 'Spot on!'], ['🏆', 'What a pick!']] as const;
/** Paper from both corners, from the top or from the middle. */
function confetti(root: HTMLElement, type: number) {
  if (calm.matches) return;
  const W = root.clientWidth, H = root.clientHeight, colours = ['#ffb81c', '#2bd47d', '#ff5a63', '#5b8cff', '#fff', '#c77dff'], r = Math.random;
  for (let i = 0; i < 90; i++) {
    const el = document.createElement('i'), side = i % 2, turn = r() * Math.PI * 2, far = 90 + r() * 230, spin = (r() - 0.5) * 1400;
    const [x, y] = type === 0 ? [side ? W : 0, H * 0.82] : type === 1 ? [r() * W, -20] : [W / 2, H * 0.4];
    const [dx, dy] = type === 0 ? [(side ? -1 : 1) * (40 + r() * W * 0.75), -(H * 0.25 + r() * H * 0.5)] : type === 1 ? [(r() - 0.5) * 60, H * 0.3] : [Math.cos(turn) * far, Math.sin(turn) * far - 60];
    el.className = 'paper';
    el.style.cssText = `left:${x}px;top:${y}px;width:${6 + r() * 6}px;height:${i % 3 ? 6 + r() * 9 : 4}px;background:${colours[i % 6]}`;
    root.append(el);
    el.animate([{ transform: 'none', opacity: 1, easing: 'cubic-bezier(.1,.7,.4,1)' }, { transform: `translate(${dx}px,${dy}px) rotate(${spin / 2}deg)`, opacity: 1, offset: 0.4, easing: 'cubic-bezier(.5,0,.9,.6)' }, { transform: `translate(${dx * 1.15}px,${dy + H * 0.75}px) rotate(${spin}deg)`, opacity: 0 }],
      { duration: 2200 + r() * 1100, delay: type === 1 ? r() * 700 : r() * 160, fill: 'backwards' }).onfinish = () => el.remove();
  }
}

/** Shown when an over I picked has been scored: green when right, red when not. */
export function Verdict({ result, close, again }: { result: Result; close: () => void; again: () => void }) {
  const { pick, before, rank, players } = result, win = pick.points === 10, box = useRef<HTMLDivElement>(null);
  const [type] = useState(() => Math.floor(Math.random() * WINS.length)), [points, setPoints] = useState(before);
  useEffect(() => {
    if (win) confetti(box.current!, type % 3);
    const count = setInterval(() => setPoints((n) => Math.min(n + 1, before + pick.points!)), 80), end = setTimeout(close, 4500);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    addEventListener('keydown', key);
    return () => { clearInterval(count); clearTimeout(end); removeEventListener('keydown', key); };
  }, []);
  return (
    <div ref={box} className={`verdict ${win ? 'win' : 'miss'}`} onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="pcard num" role="status">
        {win ? <span className="face" aria-hidden="true">{WINS[type]![0]}</span> : <Stumps />}
        <h2>{win ? WINS[type]![1] : pick.points ? 'So close!' : 'Not this time'}</h2>
        <div className="gain">{pick.points ? `+${pick.points}` : '0 points'}</div>
        <p>Over {pick.over} went for {plural(pick.runs ?? 0, 'run')}.<br />You picked {pick.bucket}.</p>
        <div className="tot"><span aria-hidden="true">Your points<b>{points}</b></span><span>Your rank<b>{rank} of {players}</b></span></div>
        <button onClick={again}>Make your next pick</button>
      </div>
    </div>
  );
}
