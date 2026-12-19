import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sectionStatuses, lessonStatus } from '../../src/engine/progress.js';
import { defaultState } from '../../src/state/migrate.js';

const secs = [
  { id: 's01', lessons: [{ id: 'a' }, { id: 'b' }] },
  { id: 's02', lessons: [{ id: 'c' }] },
  { id: 's03', lessons: [{ id: 'd' }] },
];

test('first section open, rest locked at start', () => {
  const st = sectionStatuses(defaultState(0), secs).map((s) => s.status);
  assert.deepEqual(st, ['new', 'locked', 'locked']);
});

test('finishing a section unlocks the next', () => {
  const s = defaultState(0);
  s.lessons.a = { step: 0, done: true };
  s.lessons.b = { step: 0, done: true };
  s.lessons.c = { step: 1, done: false };
  assert.deepEqual(sectionStatuses(s, secs).map((x) => x.status), ['done', 'in-progress', 'locked']);
  assert.equal(lessonStatus(s, { id: 'c' }), 'in-progress');
  assert.equal(lessonStatus(s, { id: 'd' }), 'new');
});
