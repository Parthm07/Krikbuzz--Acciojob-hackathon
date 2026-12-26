import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bestVoices, sentences, voiceName } from '../src/speaker.ts';
import { bestGuess, spoken } from '../src/voice.ts';

test('the guess that names a player or team of this match is used', () => {
  const names = ['Rao', 'Pawar', 'Jaipur', 'Jets'];
  assert.equal(bestGuess(['how many runs did row make', 'how many runs did Rao make'], names), 'how many runs did Rao make');
  assert.equal(bestGuess(['how many wickets for power', 'how many wickets for pawar '], names), 'how many wickets for pawar');
  assert.equal(bestGuess(['what is the score', 'what is the store'], names), 'what is the score');   // no name: the browser's first guess
  assert.equal(bestGuess([], names), '');
});

test('an answer is read the way people say it', () => {
  assert.equal(spoken('Jaipur Jets: 119/4 in 13.2 overs'), 'Jaipur Jets: 119 for 4 in 13.2 overs.');
  assert.equal(spoken('A. Mehra is the top scorer, with 7 off 2 balls.'), 'A Mehra is the top scorer, with 7 off 2 balls.');
  const list = ['6 wickets so far', ...Array.from({ length: 6 }, (_, i) => `• ${i + 1}0/${i + 1}: K. Rao, caught`)].join('\n');
  assert.equal(spoken(list), '6 wickets so far. 10 for 1: K Rao, caught. 20 for 2: K Rao, caught. 30 for 3: K Rao, caught. 40 for 4: K Rao, caught. The rest is on your screen.');
});

test('the best English voice comes first', () => {
  const v = (name: string, lang: string) => ({ name, lang, voiceURI: name });
  const names = (all: ReturnType<typeof v>[]) => bestVoices(all).map((x) => x.name);
  assert.deepEqual(names([v('Microsoft David - English (United States)', 'en-US'), v('Google Deutsch', 'de-DE'), v('Google US English', 'en-US'), v('Google UK English Female', 'en-GB'), v('Google UK English Male', 'en-GB')]),
    ['Google UK English Male', 'Google UK English Female', 'Google US English', 'Microsoft David - English (United States)']);
  assert.equal(names([v('Google UK English Male', 'en-GB'), v('Microsoft Neerja Online (Natural) - English (India)', 'en-IN')])[0], 'Microsoft Neerja Online (Natural) - English (India)');
  assert.deepEqual(names([v('Zarvox', 'en-US'), v('Samantha', 'en-US'), v('English India', 'en_IN')]), ['English India', 'Samantha']);   // Android writes en_IN
  assert.deepEqual(['Microsoft Neerja Online (Natural) - English (India)', 'Microsoft David - English (United States)', 'Google UK English Male'].map(voiceName), ['Neerja', 'David', 'UK English Male']);
});

test('a long answer is said one sentence at a time', () => {
  assert.deepEqual(sentences('Rao has 50 off 23. At 5.4 runs an over! Done.'), ['Rao has 50 off 23.', 'At 5.4 runs an over!', 'Done.']);
});
