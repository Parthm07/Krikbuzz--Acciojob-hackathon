import { useSyncExternalStore } from 'react';

/**
 * The voice that reads answers aloud. It belongs to the phone or browser, not to us: each one has its own list,
 * so we take the best English voice there is, and the fan can change it.
 */
type Known = Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'voiceURI'>;
const KEY = 'voice', MOST = 6;
/** Apple also has joke voices, such as Bells and Zarvox. */
const JOKES = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|eddy|flo|fred|good news|grandma|grandpa|jester|junior|kathy|organ|ralph|reed|rocko|sandy|shelley|superstar|trinoids|whisper|wobble|zarvox)\b/i;

/** English voices, best first: natural ones, then Indian English because it says our players' names right, then British. */
export function bestVoices<V extends Known>(all: V[]): V[] {
  const score = ({ name, lang }: V) => (/natural|premium|enhanced|neural/i.test(name) ? 8 : 0) + (/^en.in/i.test(lang) ? 4 : /^en.gb/i.test(lang) ? 2 : 0) + (/google/i.test(name) ? 3 : 0) + (/\bmale/i.test(name) ? 1 : 0);
  return all.filter((v) => /^en\b|^en_/i.test(v.lang) && !JOKES.test(v.name)).sort((a, b) => score(b) - score(a)).slice(0, MOST);
}
/** 'Microsoft Neerja Online (Natural) - English (India)' is 'Neerja', and 'Google UK English Male' is 'UK English Male'. */
export const voiceName = (name: string) => name.replace(/^(Microsoft|Google) /, '').replace(/ Online\b.*| - English.*/, '');

/** Chrome stops its online voices after about 15 seconds, so a long answer is said one sentence at a time. */
export const sentences = (text: string) => text.split(/(?<=[.!?]) +(?=\S)/).filter(Boolean);

const synth = globalThis.speechSynthesis as SpeechSynthesis | undefined, listeners = new Set<() => void>();
let voices: SpeechSynthesisVoice[] = [], picked: string | null = null;
try { picked = localStorage.getItem(KEY); } catch { /* private mode: the best voice */ }
const current = () => Math.max(0, voices.findIndex((v) => v.voiceURI === picked));
let shown = '';
/** Browsers fill the list a moment after the page opens. */
function refresh() {
  voices = bestVoices(synth?.getVoices() ?? []);
  shown = voices.length > 1 ? `Voice ${current() + 1} of ${voices.length}: ${voiceName(voices[current()]!.name)}` : '';
  listeners.forEach((l) => l());
}
if (synth) { refresh(); synth.addEventListener?.('voiceschanged', refresh); }

/** Reads a text aloud. `done` is called when it ends, is stopped or fails. */
export function speak(text: string, done: () => void = () => {}) {
  if (!synth) { done(); return; }
  const voice = voices[current()], parts = sentences(text);
  parts.forEach((part, i) => {
    const words = new SpeechSynthesisUtterance(part);
    if (voice) words.voice = voice;
    words.lang = voice?.lang ?? 'en-IN';
    if (i === parts.length - 1) words.onend = done;
    words.onerror = done;
    synth.speak(words);
  });
}
export const hush = () => synth?.cancel();

/** Goes to the next voice, remembers it and lets the fan hear it. */
export function nextVoice() {
  const next = voices[(current() + 1) % voices.length];
  if (!next) return;
  picked = next.voiceURI;
  try { localStorage.setItem(KEY, picked); } catch { /* private mode: until the page is closed */ }
  refresh();
  hush();
  speak('I will read your answers in this voice.');
}
/** 'Voice 1 of 5: UK English Male', or nothing when there is no choice. */
export const useVoiceName = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => shown);
