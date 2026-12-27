import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { api } from './auth';
import { useNewest } from './keyboard';
import { lastSaid, type Message } from './said';
import { nextVoice, useVoiceName } from './speaker';
import { canListen, useVoice, type Voice } from './voice';

const IDEAS = ['Who is the best player so far?', 'Who is the top scorer?', 'Which ball suits this pitch?', 'kitne chhakke lage?', 'What lengths have been bowled?', 'Who will win?'];
const KEY = 'ask-1';
let id = 0;

/** What this fan has asked about this match, kept on the phone so it is still there after a reload. */
function saved(userId: string, run: number): Message[] {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { userId: string; run: number; messages: Message[] } | null;
    return kept?.userId === userId && kept.run === run ? kept.messages.map((m) => ({ ...m, id: ++id })) : [];
  } catch { return []; }
}

/** Questions go to the server, which answers only from this match's saved balls. */
export function useAsk(offline: boolean, userId: string | undefined, run: number | undefined) {
  const [messages, setMessages] = useState<Message[]>([]), latest = useRef(messages), owner = useRef('');
  latest.current = messages;
  // A new match or another fan starts with an empty chat.
  useEffect(() => {
    if (!userId) { owner.current = ''; setMessages([]); try { localStorage.removeItem(KEY); } catch { /* private mode */ } return; }
    if (run === undefined) return;
    owner.current = '';   // nothing is saved until the kept messages are shown
    setMessages(saved(userId, run));
  }, [userId, run]);
  useEffect(() => {
    if (!userId || run === undefined) return;
    const now = `${userId} ${run}`;
    if (owner.current !== now) { owner.current = now; return; }
    try { localStorage.setItem(KEY, JSON.stringify({ userId, run, messages: messages.filter((m, i) => !m.waiting && !messages[i + 1]?.waiting).slice(-60) })); } catch { /* private mode: kept until the page is closed */ }
  }, [messages]);
  /** Shows the question and its answer, and gives the answer back so that it can be read aloud. */
  const ask = async (question: string): Promise<string> => {
    const reply = ++id, history = lastSaid(latest.current), away = "You're offline. Reconnect and try again.";
    if (offline) { setMessages((m) => [...m, { id: ++id, mine: true, text: question }, { id: reply, text: away, failed: true }]); return away; }
    setMessages((m) => [...m, { id: ++id, mine: true, text: question }, { id: reply, text: 'Checking the match data…', waiting: true }]);
    const show = (text: string, failed = false) => { setMessages((m) => m.map((x) => (x.id === reply ? { id: reply, text, failed } : x))); return text; };
    try { return show((await api<{ answer: string }>('/api/matches/demo/ask', { question, history }, 30_000)).answer); } catch (err) { return show((err as Error).message, true); }
  };
  return { messages, ask };
}

/** A reply is one sentence, or a heading, group names and lines that start with a bullet. */
function Reply({ text }: { text: string }) {
  const lines = text.split('\n');
  if (lines.length === 1) return text;
  return lines.map((line, i) => (line.startsWith('• ') ? <p key={i} className="li">{line.slice(2)}</p> : <p key={i} className={i ? 'group' : 'top'}>{line}</p>));
}

export function Ask({ messages, ask }: Pick<ReturnType<typeof useAsk>, 'messages' | 'ask'>) {
  const end = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null), voiceName = useVoiceName();
  useNewest(list);
  useEffect(() => { if (messages.length) end.current?.scrollIntoView({ block: 'end' }); }, [messages]);
  return (
    <>
      <h1>Ask the match</h1><p className="lead">Answers come only from this match's data.</p>
      <div className="sugg">{IDEAS.map((q) => <button key={q} onClick={() => ask(q)}>{q}</button>)}</div>
      {canListen && voiceName && <button className="more" onClick={nextVoice} aria-label={`${voiceName}. Change voice`}>{voiceName}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg></button>}
      <ul className="msgs" aria-live="polite" ref={list}>
        {messages.map((m) => <li key={m.id} className={`msg ${m.mine ? 'mine' : ''} ${m.failed ? 'blocked' : ''}`}><div className="bub">{m.mine ? m.text : <Reply text={m.text} />}</div></li>)}
      </ul>
      <div ref={end} />
    </>
  );
}

/** The box for questions, with a mic where the browser can listen. `names` are the players and teams of this match. */
export function AskBox({ ask, names }: { ask: (question: string) => Promise<string>; names: string[] }) {
  const voice = useVoice(names, ask);
  return (
    <>
      <p className={voice.problem ? 'said-no' : 'sr'} role="status">{voice.problem || (voice.state === 'listening' ? 'Listening' : '')}</p>
      <Composer placeholder="Ask a question" send={(text) => { voice.stop(); void ask(text); }} voice={canListen ? voice : undefined} />
    </>
  );
}

const MIC = { idle: 'Ask by voice', listening: 'Stop listening', speaking: 'Stop reading the answer' };

/** The box for writing a message. With `emojis` it also has a button that opens them, and with `voice` a mic. */
export function Composer({ placeholder, send, emojis, voice }: { placeholder: string; send: (text: string) => void; emojis?: string[]; voice?: Voice }) {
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
        <input ref={input} style={emojis ? undefined : { paddingLeft: 16 }} aria-label={placeholder} placeholder={voice?.state === 'listening' ? 'Listening…' : placeholder} maxLength={200} enterKeyHint="send" readOnly={voice?.state === 'listening'} value={voice?.heard || text} onChange={(e) => setText(e.target.value)} />
        {voice && <button type="button" className={`smile mic ${voice.state}`} aria-label={MIC[voice.state]} onClick={voice.tap}><svg viewBox="0 0 24 24" aria-hidden="true">{voice.state === 'idle' ? <path d="M12 3.500a2.700 2.700 0 0 0-2.700 2.700v5.600a2.700 2.700 0 0 0 5.400 0V6.200A2.700 2.700 0 0 0 12 3.500zM6 11.500a6 6 0 0 0 12 0M12 17.500v3" /> : <rect x="7.500" y="7.500" width="9" height="9" rx="1.500" fill="currentColor" />}</svg></button>}
      </div>
      <button className="send" aria-label="Send"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 20.5 21.5 12 3 3.5 3 10l11 2-11 2z" /></svg></button>
    </form>
    {picking && <div className="emojis" role="group" aria-label="Emojis">{emojis!.map((e) => <button key={e} type="button" onClick={() => add(e)}>{e}</button>)}</div>}
    </>
  );
}
