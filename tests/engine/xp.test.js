import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, memoryStorage } from '../../src/state/store.js';
import { awardLesson, awardQuiz, awardPbq, XP } from '../../src/engine/xp.js';

const store = () => createStore(memoryStorage());

test('a lesson pays once', () => {
  const s = store();
  assert.equal(awardLesson(s, 's01-l1'), XP.lesson);
  assert.equal(awardLesson(s, 's01-l1'), 0);
  assert.equal(s.get().xp, XP.lesson);
});

test('quiz XP only above the best score', () => {
  const s = store();
  assert.equal(awardQuiz(s, 'q', 3, 8), 3 * XP.quizCorrect);
  assert.equal(awardQuiz(s, 'q', 2, 8), 0);
  assert.equal(awardQuiz(s, 'q', 8, 8), 5 * XP.quizCorrect);
  assert.equal(s.get().quizzes.q.best, 8);
  assert.equal(s.get().quizzes.q.attempts, 3);
});

test('PBQ hints lower the reward, never below half', () => {
  const s = store();
  assert.equal(awardPbq(s, 'pbqs', 'p', 50, 2), 30);
  assert.equal(awardPbq(s, 'pbqs', 'p', 50, 0), 20, 'solving again without hints pays the difference');
  assert.equal(awardPbq(s, 'pbqs', 'p', 50, 0), 0);
  assert.equal(awardPbq(s, 'bosses', 'b', 40, 5), 20);
});

import { shuffledOrder } from '../../src/ui/shuffle.js';
test('shuffledOrder is a permutation and actually moves things', () => {
  const o = shuffledOrder(4);
  assert.deepEqual([...o].sort(), [0, 1, 2, 3]);
  const firsts = new Set(Array.from({ length: 50 }, () => shuffledOrder(4)[0]));
  assert.ok(firsts.size > 1);
});
