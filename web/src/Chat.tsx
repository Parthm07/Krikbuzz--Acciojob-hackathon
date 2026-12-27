import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChatMessage } from '../../server/src/chat.ts';
import { api, type User } from './auth';
import type { Feed, State } from './feed';

/** A message of mine that is on its way or was not sent. It is shown below the message with id `after`. */
interface Draft { key: number; after: number; text: string; problem?: string; blocked?: boolean }
const URL = '/api/matches/demo/chat';
const split = (text: string) => [...new Intl.Segmenter().segment(text)].map((x) => x.segment);
export const EMOJIS = split('🏏🔥👏🎉🙌💪🏆🎯😀😂🤣😍🥳😎🤩😮😱😭😅😡🤔🙄😴🥶👍👎🙏👀🤞✌️🤝👋💙💚❤️💛🧡💔⭐⚡💥🚀🐐👑🇮🇳☔🍿☕');
/** Up to three emojis and nothing else are shown big. */
const onlyEmojis = (text: string) => { const all = split(text.replace(/\s/g, '')); return all.length <= 3 && all.every((x) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(x)); };
let key = 0;

/** The chat lives in App, so messages keep coming on every tab. */
export function useChat(feed: Feed, user: User | null, state: State) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading'), [drafts, setDrafts] = useState<Draft[]>([]);
  const id = user?.id, online = state.status === 'live' || state.status === 'syncing';   // while missed balls play back, the chat already works
  // Also after a reconnect, for the messages missed in between.
  const load = useCallback(async () => {
    try { feed.addChat((await api<{ messages: ChatMessage[] }>(URL)).messages); setStatus('ready'); } catch { setStatus((s) => (s === 'ready' ? s : 'error')); }
  }, [feed]);
  useEffect(() => { if (id && online) void load(); }, [id, online, load]);
  useEffect(() => { setDrafts([]); }, [id]);

  const send = async (text: string, again?: Draft) => {
    const draft: Draft = { key: ++key, after: feed.state.chat.at(-1)?.id ?? 0, text };
    setDrafts((all) => [...all.filter((d) => d !== again), draft]);
    const change = (to: Partial<Draft>) => setDrafts((all) => all.map((d) => (d.key === draft.key ? { ...d, ...to } : d)));
    if (!online) return change({ problem: "You're offline." });
    try {
      const { message } = await api<{ message: ChatMessage }>(URL, { text });
      feed.addChat([message]);
      setDrafts((all) => all.filter((d) => d.key !== draft.key));
    } catch (err) { change({ problem: (err as Error).message, blocked: (err as { status?: number }).status === 422 }); }
  };
  return { status, load, messages: state.chat, drafts, send };
}

export function Chat({ status, load, messages, drafts, send, myId }: ReturnType<typeof useChat> & { myId: string }) {
  const list = useRef<HTMLUListElement>(null), atEnd = useRef(true), mine = drafts.at(-1)?.key;
  const toEnd = () => { const page = list.current?.closest('.page'); page?.scrollTo(0, page.scrollHeight); };
  // The newest message stays in view, also when the keyboard or the emojis take some of the space. Not while the fan has scrolled up to read.
  useEffect(() => {
    const page = list.current!.closest('.page')!, scrolled = () => { atEnd.current = page.scrollHeight - page.scrollTop - page.clientHeight < 80; };
    const resized = new ResizeObserver(() => { if (atEnd.current) toEnd(); });
    page.addEventListener('scroll', scrolled);
    resized.observe(page);
    return () => { page.removeEventListener('scroll', scrolled); resized.disconnect(); };
  }, []);
  useLayoutEffect(() => { if (atEnd.current) toEnd(); }, [messages, drafts, status]);
  useLayoutEffect(() => { if (mine) toEnd(); }, [mine]);   // my own message always shows

  const draftsAfter = (from: number, to: number) => drafts.filter((d) => d.after >= from && d.after < to).map((d) => (
    <li key={`d${d.key}`} className={`msg mine ${d.problem ? 'blocked' : 'sending'} ${onlyEmojis(d.text) ? 'big' : ''}`}>
      <div className="bub">{d.text}</div>
      <div className="src">{d.problem ? <>Not sent. {d.problem} {!d.blocked && <button onClick={() => void send(d.text, d)}>Try again</button>}</> : 'Sending…'}</div>
    </li>
  ));
  return (
    <>
      <h1>Fan chat</h1><p className="lead">Keep it friendly. Abuse is blocked.</p>
      {!messages.length && !drafts.length && (status === 'loading' ? <p className="soon" role="status">Loading the chat…</p>
        : status === 'error' ? <div className="soon"><p>The chat could not be loaded.</p><button className="btn main" style={{ marginTop: 14 }} onClick={() => void load()}>Try again</button></div>
        : <p className="soon">No messages yet. Be the first to say something.</p>)}
      <ul className="msgs" ref={list} role="log" aria-label="Messages">
        {draftsAfter(0, messages[0]?.id ?? Infinity)}
        {messages.flatMap((m, i) => [
          <li key={m.id} className={`msg ${m.userId === myId ? 'mine' : ''} ${onlyEmojis(m.text) ? 'big' : ''}`}>{m.userId !== myId && <div className="nm">{m.name}</div>}<div className="bub">{m.text}</div></li>,
          ...draftsAfter(m.id, messages[i + 1]?.id ?? Infinity),
        ])}
      </ul>
    </>
  );
}
