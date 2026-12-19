import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, memoryStorage } from '../../src/state/store.js';
import { awardLesson, awardQuiz, awardPbq, awardDanger, XP } from '../../src/engine/xp.js';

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

test('awards count as activity for the streak; Review answers pay and move boxes', async () => {
  const { awardReview } = await import('../../src/engine/xp.js');
  const st = store();
  awardLesson(st, 's01-l1');
  assert.equal(st.get().streak.current, 1);
  st.update((s) => { s.review['s01-q1'] = { box: 1, due: 0 }; });
  const r = awardReview(st, 's01-q1', true);
  assert.equal(r.outcome, 'promoted');
  assert.equal(r.got, 2);
  assert.equal(st.get().review['s01-q1'].box, 2);
  assert.equal(awardReview(st, 'missing', true).got, 0);
});

test('Spot the Danger records a perfect run', () => {
  const st = store();
  awardDanger(st, 's02-d1', 40, true);
  assert.equal(st.get().danger['s02-d1'].perfect, true);
  awardDanger(st, 's02-d1', 10, false);
  assert.equal(st.get().danger['s02-d1'].perfect, true, 'a later worse run keeps it');
});
