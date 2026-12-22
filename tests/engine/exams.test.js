import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawQuestions, scoreExam, lessonLocked, examAvailable, examPassed, PASS_PCT } from '../../src/engine/exams.js';
import { sectionDone, sectionStatuses } from '../../src/engine/progress.js';
import { defaultState } from '../../src/state/migrate.js';
import { awardExam, skipExam, saveExamProgress } from '../../src/engine/xp.js';

const sec = {
  id: 's09x', lessons: ['a', 'b', 'c', 'd'].map((x) => ({ id: 'x-' + x, steps: [] })),
  exams: [{ id: 'x-mid', kind: 'midterm', after: 'x-b', perLesson: 2, xp: 50 }, { id: 'x-final', kind: 'final', perLesson: 2, xp: 100 }],
  examBank: ['a', 'b', 'c', 'd'].flatMap((l) => [1, 2, 3].map((n) => ({ id: `q-${l}${n}`, lesson: 'x-' + l }))),
};
const store = (s) => ({ get: () => s, update: (fn) => fn(s) });
let seed = 1; const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

test('draw: perLesson questions for each covered lesson; midterm covers the first half', () => {
  const s = defaultState(0);
  const mid = drawQuestions(sec, sec.exams[0], s, rng);
  assert.equal(mid.length, 4);
  assert.deepEqual([...new Set(mid.map((q) => q.lesson))], ['x-a', 'x-b']);
  assert.equal(drawQuestions(sec, sec.exams[1], s, rng).length, 8);
});

test('draw: unseen questions come first, so a retake differs', () => {
  const s = defaultState(0);
  const first = drawQuestions(sec, sec.exams[1], s, rng);
  awardExam(store(s), sec.exams[1], { pct: 0, passed: false }, first.map((q) => q.id));
  const second = drawQuestions(sec, sec.exams[1], s, rng);
  for (const l of ['x-a', 'x-b', 'x-c', 'x-d']) {
    const unseen = second.filter((q) => q.lesson === l && !first.some((f) => f.id === q.id));
    assert.equal(unseen.length, 1, 'the one unseen question of ' + l + ' is asked');
  }
});

test('score: pass needs 85% and at least one right per lesson', () => {
  const qs = [1, 2, 3, 4, 5, 6, 7].flatMap((n) => [{ id: `a${n}`, lesson: `L${n}` }, { id: `b${n}`, lesson: `L${n}` }]); // 14 questions
  const res = (wrong) => Object.fromEntries(qs.map((q) => [q.id, !wrong.includes(q.id)]));
  assert.equal(PASS_PCT, 85);
  assert.ok(scoreExam(qs, res(['a1', 'a2'])).passed, '12/14 = 85.7%');
  assert.ok(!scoreExam(qs, res(['a1', 'a2', 'a3'])).passed, '11/14 = 78.6%');
  assert.ok(!scoreExam(qs, res(['a1', 'b1'])).passed || false, 'a lesson with nothing right fails even at 85.7%');
  assert.deepEqual(scoreExam(qs, res(['a1', 'b1'])).missedLessons, ['L1']);
});

test('gating: second half locked until the midterm passes; final needs the midterm', () => {
  const s = defaultState(0);
  assert.equal(lessonLocked(s, sec, 1), false);
  assert.equal(lessonLocked(s, sec, 2), true);
  assert.equal(examAvailable(s, sec, sec.exams[0]).ok, false, 'lessons not done');
  s.lessons['x-a'] = { step: 0, done: true }; s.lessons['x-b'] = { step: 0, done: true };
  assert.equal(examAvailable(s, sec, sec.exams[0]).ok, true);
  awardExam(store(s), sec.exams[0], { pct: 100, passed: true }, []);
  assert.equal(lessonLocked(s, sec, 2), false);
  assert.ok(s.xp === 50);
  s.lessons['x-c'] = { step: 0, done: true }; s.lessons['x-d'] = { step: 0, done: true };
  assert.equal(sectionDone(s, sec), false, 'final not passed');
  awardExam(store(s), sec.exams[1], { pct: 90, passed: true }, []);
  assert.equal(sectionDone(s, sec), true);
  assert.equal(s.xp, 50 + 90);
});

test('a section without exams keeps the lessons-only rule', () => {
  const plain = { id: 'p', lessons: [{ id: 'p-1', steps: [] }] };
  const s = defaultState(0); s.lessons['p-1'] = { step: 0, done: true };
  assert.equal(sectionDone(s, plain), true);
  assert.equal(lessonLocked(s, plain, 0), false);
});

test('next section stays locked until the final exam is passed', () => {
  const s = defaultState(0);
  for (const l of sec.lessons) s.lessons[l.id] = { step: 0, done: true };
  const next = { id: 'n', lessons: [{ id: 'n-1', steps: [] }] };
  assert.equal(sectionStatuses(s, [sec, next])[1].status, 'locked');
  awardExam(store(s), sec.exams[0], { pct: 100, passed: true }, []);
  awardExam(store(s), sec.exams[1], { pct: 100, passed: true }, []);
  assert.equal(sectionStatuses(s, [sec, next])[1].status, 'new');
});

test('three fails in a row, then unlock anyway: no XP, but it opens the way', () => {
  const s = defaultState(0);
  for (let i = 0; i < 3; i++) awardExam(store(s), sec.exams[0], { pct: 40, passed: false }, []);
  assert.equal(s.exams['x-mid'].fails, 3);
  assert.equal(examPassed(s, 'x-mid'), false);
  skipExam(store(s), 'x-mid');
  assert.equal(examPassed(s, 'x-mid'), true);
  assert.equal(lessonLocked(s, sec, 2), false);
  assert.equal(s.xp, 0);
});

test('a retake only pays the difference, and an in-progress draw is saved and cleared', () => {
  const s = defaultState(0);
  saveExamProgress(store(s), 'x-mid', { ids: ['q-a1'], i: 0, results: {}, msgs: {} });
  assert.deepEqual(s.exams['x-mid'].current.ids, ['q-a1']);
  awardExam(store(s), sec.exams[0], { pct: 90, passed: true }, ['q-a1']);
  assert.equal(s.exams['x-mid'].current, null);
  assert.equal(s.xp, 45);
  awardExam(store(s), sec.exams[0], { pct: 100, passed: true }, []);
  assert.equal(s.xp, 50);
  awardExam(store(s), sec.exams[0], { pct: 85, passed: true }, []);
  assert.equal(s.xp, 50);
});

test('a long section is capped at MAX_QUESTIONS, one per lesson at least', async () => {
  const { examSize, examPlan, MAX_QUESTIONS } = await import('../../src/engine/exams.js');
  const ids = Array.from({ length: 12 }, (_, i) => 'L' + i);
  const big = { id: 'big', lessons: ids.map((id) => ({ id, steps: [] })), exams: [{ id: 'big-final', kind: 'final', perLesson: 3, xp: 1 }],
    examBank: ids.flatMap((l) => [1, 2, 3, 4].map((n) => ({ id: l + n, lesson: l }))) };
  assert.equal(examSize(big, big.exams[0]), MAX_QUESTIONS);
  const plan = examPlan(big, big.exams[0], rng);
  assert.ok(ids.every((id) => plan[id] >= 1 && plan[id] <= 3));
  assert.equal(drawQuestions(big, big.exams[0], defaultState(0), rng).length, MAX_QUESTIONS);
});

test('a lesson asked only one question cannot fail the paper by itself', () => {
  const qs = [{ id: 'a', lesson: 'L1' }, { id: 'b', lesson: 'L2' }, { id: 'c', lesson: 'L2' }];
  assert.ok(!scoreExam(qs, { a: false, b: true, c: true }).missedLessons.length);
  assert.deepEqual(scoreExam(qs, { a: true, b: false, c: false }).missedLessons, ['L2']);
});
