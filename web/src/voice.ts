import { useEffect, useRef, useState } from 'react';

/**
 * Voice "Ask the match". The browser turns speech into text and reads the answer aloud, so our server only ever gets the text,
 * exactly as if it had been typed. No AI limit is used for this, and a browser without speech simply has no mic button.
 */
const LANGUAGE = 'en-IN';   // Indian English also writes Hinglish in English letters, which Ask understands
/** TypeScript does not know this browser feature yet, so here are the parts we use. */
interface Listener {
  lang: string; interimResults: boolean; maxAlternatives: number;
  onresult: (e: { results: Iterable<ArrayLike<{ transcript: string }> & Iterable<{ transcript: string }> & { isFinal: boolean }> }) => void;
  onerror: (e: { error: string }) => void;
  onend: () => void;
  start(): void; abort(): void;
}
const browser = globalThis as { SpeechRecognition?: new () => Listener; webkitSpeechRecognition?: new () => Listener };
const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
export const canListen = Boolean(Recognition);

const PROBLEMS: Record<string, string> = {
  'not-allowed': 'The mic is blocked. Allow it for this site in your browser, or type your question.',
  'service-not-allowed': 'Voice is turned off in this browser. Please type your question.',
  'audio-capture': 'No mic was found. Please type your question.',
  'no-speech': "I didn't hear anything. Tap the mic and try again.",
  network: 'Voice needs the internet. Please try again or type your question.',
};

/** The browser gives a few guesses at what was said. The one that names a player or a team of this match is the likely one: "Rao", not "row". */
export function bestGuess(guesses: string[], names: string[]): string {
  const named = (text: string) => names.filter((n) => new RegExp(`\\b${n}\\b`, 'i').test(text)).length;
  return guesses.reduce((best, g) => (named(g) > named(best) ? g : best), guesses[0] ?? '').trim();
}

/** How an answer is said: "119/4" is "119 for 4", and of a long list only the start is read. */
export function spoken(answer: string): string {
  const lines = answer.replace(/(\d+)\/(\d+)/g, '$1 for $2').replace(/\b([A-Z])\. (?=[A-Z])/g, '$1 ').split('\n').map((l) => l.replace(/^• /, '').replace(/[.:]?$/, '.'));
  return [...lines.slice(0, 5), ...(lines.length > 5 ? ['The rest is on your screen.'] : [])].join(' ');
}

export type Voice = { state: 'idle' | 'listening' | 'speaking'; heard: string; problem: string; tap: () => void; stop: () => void };

/** One button does it all: tap to talk, tap again to stop. `ask` sends the question and gives back the answer. */
export function useVoice(names: string[], ask: (question: string) => Promise<string>): Voice {
  const [state, setState] = useState<Voice['state']>('idle'), [heard, setHeard] = useState(''), [problem, setProblem] = useState('');
  const mic = useRef<Listener | null>(null), turn = useRef(0);   // turn: an answer to an older question is not read out

  const stop = () => {
    turn.current++;
    mic.current?.abort();
    mic.current = null;
    window.speechSynthesis?.cancel();
    setState('idle');
    setHeard('');
  };
  useEffect(() => stop, []);   // leaving Ask turns the mic and the voice off

  const say = (text: string, mine: number) => {
    if (!window.speechSynthesis || mine !== turn.current) return;
    const words = new SpeechSynthesisUtterance(spoken(text));
    words.lang = LANGUAGE;
    words.onend = words.onerror = () => { if (mine === turn.current) setState('idle'); };
    setState('speaking');
    speechSynthesis.speak(words);
  };

  const listen = () => {
    stop();
    setProblem('');
    window.speechSynthesis?.speak(new SpeechSynthesisUtterance(''));   // iPhones speak later only if it was first allowed by a tap
    const mine = turn.current, r = new Recognition!();
    let question = '', failed = false;
    r.lang = LANGUAGE;
    r.interimResults = true;
    r.maxAlternatives = 5;
    r.onresult = (e) => {
      const said = [...e.results].map((result) => (result.isFinal ? bestGuess([...result].map((x) => x.transcript), names) : result[0]!.transcript.trim())).join(' ');
      question = said.trim().slice(0, 200);   // the longest question the server takes
      if (mine === turn.current) setHeard(question);
    };
    r.onerror = (e) => { if (mine === turn.current && e.error !== 'aborted') { failed = true; setProblem(PROBLEMS[e.error] ?? 'That did not work. Please try again or type your question.'); } };
    r.onend = () => {
      if (mine !== turn.current) return;   // stopped by a tap or by leaving
      mic.current = null;
      setState('idle');
      setHeard('');
      if (question && !failed) void ask(question).then((answer) => say(answer, mine));
      else if (!failed) setProblem(PROBLEMS['no-speech']!);
    };
    mic.current = r;
    try { r.start(); setState('listening'); } catch { setProblem('That did not work. Please try again or type your question.'); }
  };

  return { state, heard, problem, tap: state === 'idle' ? listen : stop, stop: () => { stop(); setProblem(''); } };
}
