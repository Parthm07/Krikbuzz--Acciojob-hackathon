import { useCallback, useEffect, useRef, useState } from 'react';
import type { Pick, Split, Standing, Table } from '../../server/src/predictions.ts';
import { nextOver, overEnds, sameOverId, type Bucket, type OverId } from '../../server/src/over-rules.ts';
import { api, type User } from './auth';
import type { LiveBall, State } from './feed';
import { byOver, sum } from './format';

export type { Pick, Standing };
export interface Me extends Standing { next: { name: string; points: number } | null }
export interface Result { pick: Pick; before: number; rank: number; players: number }
type MyTable = Table & { me?: Me | null };
const URL = '/api/matches/demo';

/** Runs in each over that has ended in the innings being played, oldest first. */
const pastOvers = (balls: LiveBall[]) => byOver(balls.filter((b) => b.innings === balls[0]!.innings)).filter((o) => overEnds(o[0]!) && o.at(-1)!.ball === 1).map(sum).reverse();

/** My predictions and the leaderboard. It lives in App, so the result pops up on every tab. */
export function usePredictions(user: User | null, state: State) {
  const [picks, setPicks] = useState<Pick[]>([]), [split, setSplit] = useState<Split | null>(null), [table, setTable] = useState<MyTable | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading'), [sending, setSending] = useState<Bucket | null>(null), [problem, setProblem] = useState<string | null>(null), [result, setResult] = useState<Result | null>(null);
  const ball = state.balls[0], live = state.status === 'live', run = state.match?.run ?? 0, id = user?.id;
  const known = useRef<Pick[]>([]), who = useRef(id);
  who.current = id;

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [mine, board] = await Promise.all([api<{ predictions: Pick[]; split: Split | null }>(`${URL}/predictions`), api<MyTable>(`${URL}/leaderboard`)]);
      if (who.current !== id) return;   // signed out meanwhile
      // Points that were not there before: this over has just been scored.
      const scored = mine.predictions.find((p) => p.points !== null && known.current.some((k) => sameOverId(k, p) && k.points === null));
      if (scored && board.me && scored.run === board.run) setResult({ pick: scored, before: board.me.points - scored.points!, rank: board.me.rank, players: board.players });
      known.current = mine.predictions;
      setPicks(mine.predictions); setSplit(mine.split); setTable(board); setStatus('ready');
    } catch { setStatus((s) => (s === 'ready' ? s : 'error')); }
  }, [id]);

  useEffect(() => {
    known.current = [];
    setPicks([]); setSplit(null); setTable(null); setResult(null); setProblem(null); setStatus('loading');
  }, [id]);
  useEffect(() => { if (live) void load(); }, [live, load]);

  // The server sends the new table after every scored over. If I had a pick in it, my own points are read too.
  const { news } = state;
  useEffect(() => {
    if (!news || !id) return;
    setTable((t) => ({ ...news, me: t?.run === news.run ? t.me : null }));
    if (known.current.length) void load();
  }, [news]);
  // In case that message was lost.
  const ended = ball && overEnds(ball) ? ball.seq : 0;
  useEffect(() => { if (ended && known.current.some((p) => p.points === null)) { const t = setTimeout(load, 1800); return () => clearTimeout(t); } }, [ended, load]);

  const next: OverId | null = ball ? nextOver(ball) : null, mine = next && picks.find((p) => sameOverId(p, next));
  useEffect(() => { setProblem(null); }, [next?.run, next?.innings, next?.over]);
  const pick = async (bucket: Bucket) => {
    if (!next || mine || sending || !live) return;
    setSending(bucket); setProblem(null);
    try {
      const made = await api<{ prediction: Pick; split: Split }>(`${URL}/predictions`, { innings: next.innings, over: next.over, bucket });
      known.current = [made.prediction, ...known.current];
      setPicks(known.current); setSplit(made.split);
    } catch (err) { setProblem((err as Error).message); }
    setSending(null);
  };

  const here = table?.run === run;   // else the table is still that of the match before
  return {
    status, load, picks, mine, next, split, sending, problem, pick, table, thisMatch: here, me: here ? table?.me ?? null : null, result, closeResult: useCallback(() => setResult(null), []),
    current: ball && !overEnds(ball) ? picks.find((p) => sameOverId(p, ball)) : undefined, past: ball ? pastOvers(state.balls).slice(-5) : [],
    open: live && Boolean(next) && !mine,
  };
}
export type Predictions = ReturnType<typeof usePredictions>;
