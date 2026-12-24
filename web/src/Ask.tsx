import { useEffect, useRef, useState } from 'react';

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
    try {
      const res = await fetch('/api/matches/demo/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question }), signal: AbortSignal.timeout(30_000) });
      const body = await res.json() as { answer?: string; error?: string };
      if (res.ok) show(body.answer!); else show(body.error ?? 'Something went wrong. Please try again.', true);
    } catch { show('Could not reach the server. Please try again.', true); }
  };
  return { messages, ask };
}

/** A reply is one sentence, or a heading, group names and lines that start with a bullet. */
function Reply({ text }: { text: string }) {
  const lines = text.split('\n');
  if (lines.length === 1) return text;
  return lines.map((line, i) => (line.startsWith('• ') ? <p key={i} className="li">{line.slice(2)}</p> : <p key={i} className={i ? 'group' : 'top'}>{line}</p>));
}

export function Ask({ messages, ask }: ReturnType<typeof useAsk>) {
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

export function Composer({ placeholder, send }: { placeholder: string; send: (text: string) => void }) {
  const [text, setText] = useState('');
  return (
    <form className="composer" autoComplete="off" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { send(text.trim()); setText(''); } }}>
      <div className="box"><input style={{ paddingLeft: 16 }} aria-label={placeholder} placeholder={placeholder} maxLength={200} enterKeyHint="send" value={text} onChange={(e) => setText(e.target.value)} /></div>
      <button className="send" aria-label="Send"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 20.5 21.5 12 3 3.5 3 10l11 2-11 2z" /></svg></button>
    </form>
  );
}
