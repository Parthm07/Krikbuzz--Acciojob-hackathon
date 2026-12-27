import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import type { Innings } from '../../server/src/scorer.ts';
import { canInvite, inviteShown, useAlerts } from './alerts';
import { Ask, AskBox, Composer, useAsk } from './Ask';
import { checkSession, useUser } from './auth';
import { Chat, EMOJIS, useChat } from './Chat';
import { Feed, type LiveBall, type State } from './feed';
import { ago, overs, plural, shortTeam, sum, sameOver } from './format';
import { Chip, Live, Slots } from './Live';
import { Predict, Verdict } from './Predict';
import { usePredictions } from './predictions';
import { Scorecard } from './Scorecard';
import { Account, Sheet, SignIn } from './SignIn';

const TABS = {
  live: ['Live', <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M12 5v14M6.5 12h2M15.5 12h2" /></>],
  card: ['Scorecard', <><rect x="4" y="3.500" width="16" height="17" rx="2.500" /><path d="M4 9h16M8 13h4M8 16.500h4M16 13v.1M16 16.500v.1" /></>],
  predict: ['Predict', <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4" /></>],
  chat: ['Chat', <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.200A8 8 0 1 1 20 12Z" />],
  ask: ['Ask', <><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.500 2.500 0 1 1 3.600 2.200c-.8.4-1.100.9-1.100 1.800M12 16.800v.1" /></>],
} satisfies Record<string, [string, ReactNode]>;
type Tab = keyof typeof TABS;
/** Live and Scorecard are open to everyone. The rest needs an account, and this says why. */
const WHY: Partial<Record<Tab, string>> = { predict: 'Sign in to predict the next over and join the leaderboard.', chat: 'Sign in to chat with other fans.', ask: 'Sign in to ask about the match.' };
const feed = new Feed();
/** On a laptop the live score and commentary stay on the left, and the other tabs open beside them. The same width is in styles.css. */
const laptop = matchMedia('(min-width:1000px)');
const useWide = () => useSyncExternalStore((change) => { laptop.addEventListener('change', change); return () => laptop.removeEventListener('change', change); }, () => laptop.matches);

function Banner({ state }: { state: State }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const { status, missed, updatedAt } = state;
  useEffect(() => { if (missed && !missed.long) { const t = setTimeout(feed.clearMissed, 4500); return () => clearTimeout(t); } }, [missed]);
  if (status === 'offline') return <div className="banner off" role="status"><div><b>You're offline</b><span>Last update {ago(Date.now() - updatedAt)} ago</span></div><button onClick={feed.reconnect}>Reconnect</button></div>;
  if (status === 'connecting') return <div className="banner sync" role="status"><div><b>Reconnecting</b><span>Getting the balls you missed</span></div></div>;
  if (status === 'syncing') return <div className="banner sync" role="status"><div><b>Catching up</b><span>Playing the balls you missed</span></div><button onClick={feed.skip}>Skip to live</button></div>;
  if (missed) return <div className="banner ok" role="status"><div><b>You're back live</b>{missed.balls.length ? `You missed ${plural(missed.balls.length, 'ball')}: ${plural(sum(missed.balls), 'run')}, ${plural(missed.balls.filter((b) => b.wicket).length, 'wicket')}.` : 'You missed nothing.'}</div></div>;
  return null;
}

/** Shown after 3 overs or more away. Every figure is counted from the missed balls. */
function Away({ balls }: { balls: LiveBall[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  const count = (runs: number) => balls.filter((b) => b.runsBat === runs).length, wickets = balls.filter((b) => b.wicket);
  const ends = balls.filter((b, i) => balls[i + 1]?.innings !== b.innings || balls[i + 1]?.run !== b.run).slice(-3);
  return (
    <dialog id="away" ref={ref} aria-labelledby="awTitle" onClose={feed.clearMissed}>
      <h1 id="awTitle">You missed {plural(Math.floor(balls.filter((b) => !b.extra).length / 6), 'over')}</h1><p className="lead">Here is what happened while you were away.</p>
      <div className="facts num"><span><b>{sum(balls)}</b>runs</span><span className="fW"><b>{wickets.length}</b>wickets</span><span className="f4"><b>{count(4)}</b>fours</span><span className="f6"><b>{count(6)}</b>sixes</span></div>
      <ul className="lines">
        {ends.map((b) => <li key={b.seq}><span>{b.battingTeam}</span><b>{b.totalRuns}/{b.totalWickets}</b></li>)}
        {wickets.slice(-4).map((b) => <li key={`w${b.seq}`}><span>{b.playerOut}</span><b>{b.wicket}</b></li>)}
      </ul>
      <p className="muted">The commentary is in the feed too, over by over. Tap an over to read it.</p>
      <button className="btn main" style={{ marginTop: 14 }} onClick={() => ref.current?.close()}>Go to live</button>
    </dialog>
  );
}

interface Popup { wicket: boolean; title: string; text: string; score?: string }
/** A wicket, a new innings or a new match pops up for a few seconds. Screen readers also hear fours and sixes. */
function Alerts({ state }: { state: State }) {
  const ball = state.balls[0], [popup, setPopup] = useState<Popup | null>(null), shown = useRef<LiveBall>(undefined);
  useEffect(() => {
    const previous = shown.current;   // kept here, because a new match empties the feed
    shown.current = ball;
    if (!ball || !previous || state.arrived !== 'live') return;
    const batter = state.match!.innings.at(-1)!.batters.find((b) => b.name === ball.playerOut);
    if (ball.wicket) setPopup({ wicket: true, title: 'Wicket', text: `${ball.playerOut} ${ball.wicket}${batter ? `, ${batter.runs} off ${batter.balls}` : ''}`, score: `${ball.totalRuns}/${ball.totalWickets}` });
    else if (previous.run !== ball.run) setPopup({ wicket: false, title: 'New match', text: `${previous.wrap ? `${previous.wrap.result}. ` : ''}The next match has started.` });
    else if (previous.innings !== ball.innings) setPopup({ wicket: false, title: 'Innings over', text: `${previous.battingTeam} finish on ${previous.totalRuns}/${previous.totalWickets}.` });
  }, [ball?.seq]);
  useEffect(() => { if (popup) { const t = setTimeout(() => setPopup(null), 4000); return () => clearTimeout(t); } }, [popup]);
  const big = ball && state.arrived === 'live' && (ball.wicket || ball.runsBat >= 4);
  return (
    <>
      {popup && <div className={`toast show ${popup.wicket ? 'wicket' : ''}`}><b>{popup.title}</b><span>{popup.text}</span>{popup.score && <strong>{popup.score}</strong>}</div>}
      <div className="sr" aria-live="polite">{big && `${ball.wicket ? 'Wicket' : `${ball.runsBat} runs`}. Score ${ball.totalRuns} for ${ball.totalWickets}`}</div>
    </>
  );
}

/** The small score: on the other tabs, and on Live once the big one is scrolled away. */
const Mini = ({ now, balls, open }: { now: Innings; balls: LiveBall[]; open: () => void }) => {
  const over = balls.filter((b) => sameOver(b, balls[0]!)).reverse();
  return (
  <button className="mini num" onClick={open} aria-label={`${now.battingTeam} ${now.runs} for ${now.wickets}, ${overs(now.legalBalls)} overs. Open live score`}>
    <i />{shortTeam(now.battingTeam)} <span className="sc"><b>{now.runs}/{now.wickets}</b><small>{overs(now.legalBalls)}</small></span>
    <span className="now">{over.map((b) => <Chip key={b.seq} ball={b} />)}<Slots over={over} /></span>
  </button>
  );
};

export function App() {
  const state = useSyncExternalStore(feed.subscribe, feed.get), { status, match, balls } = state;
  const away = status === 'offline' || status === 'connecting', wide = useWide(), [picked, setTab] = useState<Tab>('live'), main = useRef<HTMLElement>(null), board = useRef<HTMLElement>(null), [gone, setGone] = useState(false);
  const tab = wide && picked === 'live' ? 'card' : picked;   // Live is always open on a laptop, so its place goes to the scorecard
  const user = useUser(), [sheet, setSheet] = useState<Tab | 'account' | 'alerts' | null>(null);   // the sign in sheet remembers which tab was wanted
  const alerts = useAlerts(), asking = useAsk(away, user?.id, match?.run);
  const chat = useChat(feed, user, state), predictions = usePredictions(user, state), { result, closeResult } = predictions;
  useEffect(() => { feed.start(); checkSession(); return () => feed.stop(); }, []);
  useEffect(() => { if (!user) { setTab('live'); setSheet(null); } }, [user?.id]);
  useEffect(() => { main.current?.scrollTo(0, tab === 'chat' ? main.current.scrollHeight : 0); }, [tab]);
  // Once per phone: offer the wicket alerts, when nothing else is on the screen. The browser itself may only ask after a tap.
  const [invited, setInvited] = useState(false), quiet = status === 'live' && tab === (wide ? 'card' : 'live') && !sheet && !result && !state.missed;
  useEffect(() => {
    if (!quiet || !canInvite()) return;
    const t = setTimeout(() => { inviteShown(); setInvited(true); }, 3000);
    return () => clearTimeout(t);
  }, [quiet]);
  const now = match?.innings.at(-1);
  const open = (to: Tab) => (to === 'live' || to === 'card' || user ? setTab(to) : setSheet(to));
  const covered = (wide || tab === 'live') && gone && Boolean(now);   // scrolled down on Live, the small score takes the place of the top bar
  const live = <Live state={state} retry={feed.load} onCardGone={setGone} openCard={() => setTab('card')} />;
  const peek = covered && <div className="peek"><Mini now={now!} balls={balls} open={() => (wide ? board : main).current?.scrollTo(0, 0)} /></div>;
  const Page = wide ? 'div' : 'main';
  return (
    <div style={{ display: 'contents' }} className={away ? 'offline' : status === 'syncing' ? 'syncing' : ''}>
      <header>
        <div className="bar" inert={covered && !wide}>
          <div className="logo"><svg viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="13" fill="#e23640" /><path d="M9.5 1.5q5 11.5 0 23M16.5 1.5q-5 11.5 0 23" transform="rotate(35 13 13)" fill="none" stroke="#fff" strokeWidth="1.7" strokeDasharray="2.4 1.6" /></svg>Krikbuzz</div>
          <button className={`wifi ${status === 'offline' ? 'off' : ''}`} aria-label={status === 'offline' ? 'Turn wifi on' : 'Turn wifi off'} disabled={!match} onClick={status === 'offline' ? feed.reconnect : feed.disconnect}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 9a14 14 0 0 1 19 0M5.7 12.700a9.300 9.300 0 0 1 12.600 0M8.900 16.300a4.700 4.700 0 0 1 6.200 0" /><circle cx="12" cy="19.6" r="1.3" /><path className="cut" d="M4 3l16 18" /></svg>
          </button>
          <button className={`wifi bell ${alerts.on ? 'on' : ''}`} aria-label={`Wicket alerts: ${alerts.on ? 'on' : 'off'}`} onClick={() => setSheet('alerts')}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15zM10 21h4" /></svg>
          </button>
          {user ? <button className="avatar" aria-label={`Account: ${user.name}`} onClick={() => setSheet('account')}>{[...user.name].slice(0, 2).join('').toUpperCase()}</button>
            : <button className="signin" onClick={() => setSheet('live')}>Sign in</button>}
        </div>
        {!wide && tab !== 'live' && now && <Mini now={now} balls={balls} open={() => setTab('live')} />}
      </header>
      <Banner state={state} />
      <div className="cols">
      {wide && <div className="col">{peek}<main ref={board} className="page">{live}</main></div>}
      <div className="col">
      {!wide && peek}
      <Page ref={main as RefObject<HTMLDivElement>} className="page">
        <section key={tab} aria-label={TABS[tab][0]}>
          {tab === 'card' && match && status !== 'error' ? <Scorecard key={match.run} match={match} balls={balls} />
            : tab === 'live' || tab === 'card' ? (wide ? <p className="soon">The scorecard opens with the match.</p> : live)
            : tab === 'ask' ? <Ask {...asking} />
            : tab === 'predict' ? <Predict p={predictions} state={state} myId={user?.id ?? ''} />
            : <Chat {...chat} myId={user?.id ?? ''} />}
        </section>
      </Page>
      {tab === 'ask' && <AskBox ask={asking.ask} names={(match?.innings ?? []).flatMap((i) => [...[...i.batters, ...i.bowlers].map((p) => p.name.split(' ').at(-1)!), ...i.battingTeam.split(' '), ...i.bowlingTeam.split(' ')])} />}
      {tab === 'chat' && <Composer placeholder="Message" send={chat.send} emojis={EMOJIS} />}
      <nav aria-label="Main">
        {(Object.keys(TABS) as Tab[]).filter((t) => !wide || t !== 'live').map((t) => <button key={t} className={t === 'predict' && user && predictions.open ? 'open' : ''} aria-current={t === tab ? 'page' : undefined} onClick={() => open(t)}><svg viewBox="0 0 24 24" aria-hidden="true">{TABS[t][1]}</svg>{TABS[t][0]}</button>)}
      </nav>
      </div>
      </div>
      {(wide || tab === 'live') && <Alerts state={state} />}
      {invited && !alerts.on && (
        <Sheet title="Never miss a wicket" lead="Get a notification for each wicket, even when the app is closed. They stop an hour after you last opened the app." close={() => setInvited(false)}>
          <p className="err" role="alert" style={{ marginTop: 12 }}>{alerts.problem}</p>
          <button className="btn main" disabled={alerts.busy} onClick={alerts.change}>{alerts.busy ? 'Please wait…' : 'Turn on'}</button>
          <button className="btn line" style={{ marginTop: 10 }} onClick={() => setInvited(false)}>Not now</button>
        </Sheet>
      )}
      {sheet === 'alerts' && (
        <Sheet title="Wicket alerts" lead={alerts.on ? 'On. You get a notification for each wicket, for an hour after you last opened the app.' : 'Get a notification for each wicket, even when the app is closed. They stop an hour after you last opened the app.'} close={() => setSheet(null)}>
          <p className="err" role="alert" style={{ marginTop: 12 }}>{alerts.problem}</p>
          <button className={`btn ${alerts.on ? 'line' : 'main'}`} disabled={alerts.busy} onClick={alerts.change}>{alerts.busy ? 'Please wait…' : alerts.on ? 'Turn off' : 'Turn on'}</button>
        </Sheet>
      )}
      {sheet === 'alerts' ? null : sheet === 'account' ? user && <Account user={user} close={() => setSheet(null)} />
        : sheet && <SignIn why={WHY[sheet] ?? 'Predict, chat and ask about the match.'} done={() => { setTab(sheet); setSheet(null); }} close={() => setSheet(null)} />}
      {result && !state.missed?.long && <Verdict key={`${result.pick.run}-${result.pick.innings}-${result.pick.over}`} result={result} close={closeResult} again={() => { closeResult(); setTab('predict'); }} />}
      {state.missed?.long && <Away balls={state.missed.balls} />}
    </div>
  );
}
