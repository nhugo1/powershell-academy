import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreFlags, dangerResult, riskyLines } from '../../src/engine/danger.js';

const script = { xp: 40, lines: [
  { code: 'a', risk: null },
  { code: 'b', risk: 'high', q: { q: '?', options: ['x', 'y'], answer: 0 } },
  { code: 'c', risk: 'medium', q: { q: '?', options: ['x', 'y'], answer: 1 } },
  { code: 'd', risk: null },
] };

test('flags: hits, misses, false alarms', () => {
  assert.deepEqual(riskyLines(script), [1, 2]);
  assert.deepEqual(scoreFlags(script, [3, 1]), { hits: [1], misses: [2], falseAlarms: [3] });
});

test('result: perfect, partial, never negative', () => {
  assert.deepEqual(dangerResult(script, scoreFlags(script, [1, 2]), 2), { points: 4, max: 4, xp: 40 });
  assert.equal(dangerResult(script, scoreFlags(script, [1]), 1).xp, 20);
  assert.equal(dangerResult(script, scoreFlags(script, [0, 3]), 0).points, 0);
});
