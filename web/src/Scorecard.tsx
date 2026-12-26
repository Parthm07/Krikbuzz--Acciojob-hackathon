import { useState } from 'react';
import { inningsOver, type Innings, type Match } from '../../server/src/scorer.ts';
import { overs, shortTeam } from './format';
import type { LiveBall } from './feed';
import { Bat, Story } from './Live';

const rate = (runs: number, balls: number, per: number, digits: number) => (balls ? (runs / balls * per).toFixed(digits) : '-');

function Side({ side, playing }: { side: Innings; playing: boolean }) {
  // The first two open, then each wicket brings in one more, in order.
  const cameIn = Math.min(side.batters.length, side.wickets + 2), waiting = side.batters.slice(cameIn);
  const bowlers = side.bowlers.filter((b) => b.balls || b.runs);   // a first ball that is a wide counts as bowling
  return (
    <>
      <table className="num full">
        <caption className="sr">{side.battingTeam} batting</caption>
        <thead><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead>
        <tbody>
          {side.batters.slice(0, cameIn).map((b, i) => (
            <tr key={b.name} className={b.out ? '' : 'in'}>
              <td><span className="nm">{b.name}{playing && i === side.striker && <><Bat /><span className="sr"> on strike</span></>}</span><small>{b.how ?? (playing ? 'batting' : 'not out')}</small></td>
              <td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{rate(b.runs, b.balls, 100, 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="tally num"><span>Extras <small>wides {side.wides}, no-balls {side.extras - side.wides}</small></span><b>{side.extras}</b></p>
      <p className="tally total num"><span>Total <small>{overs(side.legalBalls)} overs, run rate {rate(side.runs, side.legalBalls, 6, 2)}</small></span><b>{side.runs}/{side.wickets}</b></p>
      {waiting.length > 0 && <><h2>{playing ? 'Yet to bat' : 'Did not bat'}</h2><p className="muted">{waiting.map((b) => b.name).join(', ')}</p></>}
      {bowlers.length > 0 && (
        <table className="num full">
          <caption className="sr">{side.bowlingTeam} bowling</caption>
          <thead><tr><th>Bowler</th><th>O</th><th>R</th><th>W</th><th>Econ</th></tr></thead>
          <tbody>{bowlers.map((b) => <tr key={b.name}><td>{b.name}</td><td>{overs(b.balls)}</td><td>{b.runs}</td><td><b>{b.wickets}</b></td><td>{rate(b.runs, b.balls, 6, 1)}</td></tr>)}</tbody>
        </table>
      )}
      {side.falls.length > 0 && <><h2>Fall of wickets</h2><ol className="falls num">{side.falls.map((f, i) => <li key={f.name}><b>{f.runs}/{i + 1}</b><span>{f.name}</span><span className="muted">{f.at} ov</span></li>)}</ol></>}
    </>
  );
}

/** Every batter and bowler of the match. It is counted from the balls on this phone, so it is live and still opens offline. */
export function Scorecard({ match, balls, close }: { match: Match; balls: LiveBall[]; close: () => void }) {
  const [picked, setPicked] = useState<number | null>(null);   // null follows the innings being played
  const latest = match.innings.length - 1, shown = picked ?? latest, first = match.innings[0]!, side = match.innings[shown], summary = balls.find((b) => b.innings === shown + 1 && b.summary)?.summary;
  return (
    <>
      <div className="back"><button onClick={close}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>Live</button><h1>Scorecard</h1></div>
      <div className="seg sides num" role="group" aria-label="Innings">
        {[first.battingTeam, first.bowlingTeam].map((team, i) => {
          const s = match.innings[i];
          return <button key={team} aria-pressed={i === shown} aria-label={team} onClick={() => setPicked(i)}>{shortTeam(team)} {s ? `${s.runs}/${s.wickets}` : ''}</button>;
        })}
      </div>
      <h2>{side?.battingTeam ?? first.bowlingTeam}</h2>
      {summary && <Story summary={summary} as="section" />}
      {side ? <Side side={side} playing={shown === latest && !inningsOver(match)} /> : <p className="empty">They bat after this innings.</p>}
    </>
  );
}
