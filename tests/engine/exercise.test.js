import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstWrong, isBrokenLine, isRightFix, fixedScript, stagesOf } from '../../src/engine/exercise.js';
import { createStore, memoryStorage } from '../../src/state/store.js';
import { awardPbq } from '../../src/engine/xp.js';

test('order: right order, first wrong position, incomplete', () => {
  const ex = { type: 'order', steps: ['a', 'b', 'c'] };
  assert.equal(firstWrong(ex, [0, 1, 2]), -1);
  assert.equal(firstWrong(ex, [0, 2, 1]), 1);
  assert.equal(firstWrong(ex, [0, 1]), 2);
});

test('order: alternative orders are accepted', () => {
  const ex = { type: 'order', steps: ['a', 'b', 'c', 'd'], alsoAccept: [[1, 0, 2, 3]] };
  assert.equal(firstWrong(ex, [1, 0, 2, 3]), -1);
  assert.equal(firstWrong(ex, [0, 1, 2, 3]), -1);
  assert.equal(firstWrong(ex, [1, 0, 3, 2]), 2);
});

test('fix: broken line, right fix, fixed script', () => {
  const ex = { type: 'fix', lines: ['x', 'y', 'z'], broken: 1, fixes: ['Y', 'q'], answer: 0 };
  assert.ok(isBrokenLine(ex, 1) && !isBrokenLine(ex, 0));
  assert.ok(isRightFix(ex, 0) && !isRightFix(ex, 1));
  assert.deepEqual(fixedScript(ex), ['x', 'Y', 'z']);
  assert.equal(stagesOf(ex).length, 1);
  assert.equal(stagesOf({ type: 'review', stages: [ex, ex] }).length, 2);
});

test('retries lower exercise XP, never below half', () => {
  const st = createStore(memoryStorage());
  assert.equal(awardPbq(st, 'pbqs', 'a', 50, 0, 2), 40);
  const st2 = createStore(memoryStorage());
  assert.equal(awardPbq(st2, 'pbqs', 'b', 50, 2, 9), 25);
});
