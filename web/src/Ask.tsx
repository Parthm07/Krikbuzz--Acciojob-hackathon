import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { api } from './auth';

export interface Message { id: number; mine?: boolean; text: string; failed?: boolean }
const IDEAS = ['Who is the best player so far?', 'Who is the top scorer?', 'What is the biggest partnership?', 'kitne chhakke lage?', 'Which over had the most runs?', 'Who will win?'];
let id = 0;

/** Questions go to the server, which answers only from this match's saved balls. */
export function useAsk(offline: boolean) {
  const [messages, setMessages] = useState<Message[]>([]);
  const ask = async (question: string) => {
    const reply = ++id;
    if (offline) return setMessages((m) => [...m, { id: ++id, mine: true, text: question }, { id: reply, text: "You're offline. Reconnect and try again.", failed: true }]);
    setMessages((m) => [...m, { id: ++id, mine: true, text: question }, { id: reply, text: 'Checking the match data…' }]);
    const show = (text: string, failed = false) => setMessages((m) => m.map((x) => (x.id === reply ? { id: reply, text, failed } : x)));
    try { show((await api<{ answer: string }>('/api/matches/demo/ask', { question }, 30_000)).answer); } catch (err) { show((err as Error).message, true); }
  };
  return { messages, ask, clear: () => setMessages([]) };
}

/** A reply is one sentence, or a heading, group names and lines that start with a bullet. */
function Reply({ text }: { text: string }) {
  const lines = text.split('\n');
  if (lines.length === 1) return text;
  return lines.map((line, i) => (line.startsWith('• ') ? <p key={i} className="li">{line.slice(2)}</p> : <p key={i} className={i ? 'group' : 'top'}>{line}</p>));
}

export function Ask({ messages, ask }: Pick<ReturnType<typeof useAsk>, 'messages' | 'ask'>) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { if (messages.length) end.current?.scrollIntoView({ block: 'end' }); }, [messages]);
  return (
    <>
      <h1>Ask the match</h1><p className="lead">Answers come only from this match's data.</p>
      <div className="sugg">{IDEAS.map((q) => <button key={q} onClick={() => ask(q)}>{q}</button>)}</div>
      <ul className="msgs" aria-live="polite">
        {messages.map((m) => <li key={m.id} className={`msg ${m.mine ? 'mine' : ''} ${m.failed ? 'blocked' : ''}`}><div className="bub">{m.mine ? m.text : <Reply text={m.text} />}</div></li>)}
      </ul>
      <div ref={end} />
    </>
  );
}

/** The box for writing a message. With `emojis` it also has a button that opens them. */
export function Composer({ placeholder, send, emojis }: { placeholder: string; send: (text: string) => void; emojis?: string[] }) {
  const [text, setText] = useState(''), [picking, setPicking] = useState(false), input = useRef<HTMLInputElement>(null);
  const add = (emoji: string) => {
    const { selectionStart, selectionEnd } = input.current!, at = selectionStart ?? text.length, next = text.slice(0, at) + emoji + text.slice(selectionEnd ?? at);
    if (next.length > 200) return;
    flushSync(() => setText(next));
    input.current!.setSelectionRange(at + emoji.length, at + emoji.length);
  };
  return (
    <>
    <form className="composer" autoComplete="off" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { send(text.trim()); setText(''); setPicking(false); } }}>
      <div className="box">
        {emojis && <button type="button" className="smile" aria-label="Emojis" aria-expanded={picking} onClick={() => setPicking(!picking)}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.2" /><path d="M8 14.2a4.600 4.600 0 0 0 8 0M9 9.500v.1M15 9.500v.1" /></svg></button>}
        <input ref={input} style={emojis ? undefined : { paddingLeft: 16 }} aria-label={placeholder} placeholder={placeholder} maxLength={200} enterKeyHint="send" value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <button className="send" aria-label="Send"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 20.5 21.5 12 3 3.5 3 10l11 2-11 2z" /></svg></button>
    </form>
    {picking && <div className="emojis" role="group" aria-label="Emojis">{emojis!.map((e) => <button key={e} type="button" onClick={() => add(e)}>{e}</button>)}</div>}
    </>
  );
}
