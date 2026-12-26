import assert from 'node:assert/strict';
import { test } from 'node:test';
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
