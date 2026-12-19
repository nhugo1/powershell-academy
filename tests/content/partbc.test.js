// Checks for sections the simulator does not run (Part B and C):
//  - the brief's minimum: 5+ lesson steps, 6 quiz questions, 2 Spot the Danger scripts
//  - a step that cites a golden case shows exactly the code that was run in
//    real PowerShell, and a predict answer IS the captured output
//  - "Order the steps" / "Fix the script" exercises and review bosses are well formed
//  - sections marked labOnly carry the brief's lab-only sentence
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const dir = new URL('../../content/', import.meta.url).pathname;
const golden = new URL('../golden/', import.meta.url).pathname;
const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
const sections = index.sections.map((e) => JSON.parse(readFileSync(join(dir, e.file), 'utf8')));
const cases = new Map(JSON.parse(readFileSync(join(golden, 'cases.json'), 'utf8')).map((c) => [c.id, c]));

export const LAB_ONLY = "This cannot be practiced in the app. Practice only on a lab or test system, never on a client's.";

const squash = (s) => s.replace(/\s+/g, ' ').trim();
function captured(id) {
  const f = join(golden, 'out/linux-core-7.7.1', id + '.txt');
  if (!existsSync(f)) return null;
  return readFileSync(f, 'utf8').split('\n').slice(2).join('\n');
}
const goldenId = (src) => (typeof src === 'string' && /^golden:[\w-]+$/.test(src) ? src.slice(7) : null);

function checkExercise(x, where) {
  assert.ok(['order', 'fix'].includes(x.type), `${where}: type`);
  if (x.type === 'order') {
    assert.ok(x.steps.length >= 3, `${where}: at least 3 steps`);
    assert.equal(new Set(x.steps).size, x.steps.length, `${where}: steps must differ`);
    for (const alt of x.alsoAccept || []) {
      assert.deepEqual([...alt].sort((a, b) => a - b), x.steps.map((_, i) => i), `${where}: alsoAccept must be a full order`);
    }
  } else {
    assert.ok(x.lines.length >= 2, `${where}: lines`);
    assert.ok(Number.isInteger(x.broken) && x.broken >= 0 && x.broken < x.lines.length, `${where}: broken`);
    assert.ok(x.fixes.length >= 3 && x.answer >= 0 && x.answer < x.fixes.length, `${where}: fixes`);
    assert.ok(!x.fixes.includes(x.lines[x.broken]), `${where}: the broken line itself must not be a fix option`);
  }
  assert.ok(x.explain, `${where}: explain`);
}

for (const sec of sections) {
  if (sec.live) continue;

  test(`${sec.id}: meets the minimum content`, () => {
    const steps = sec.lessons.reduce((n, l) => n + l.steps.length, 0);
    assert.ok(steps >= 5, 'at least 5 lesson steps');
    assert.ok((sec.quiz || []).length >= 6, 'at least 6 quiz questions');
    assert.ok((sec.danger || []).length >= 2, 'at least 2 Spot the Danger scripts');
  });

  test(`${sec.id}: golden-sourced steps match real PowerShell`, () => {
    for (const l of sec.lessons) {
      l.steps.forEach((st, i) => {
        const id = goldenId(st.source);
        if (!id || !st.code) return;
        const where = `${l.id} step ${i + 1} (${id})`;
        const c = cases.get(id);
        assert.ok(c, `${where}: no such golden case`);
        assert.equal(st.code, c.cmd, `${where}: code differs from what was run`);
        const out = captured(id);
        assert.ok(out !== null, `${where}: not captured`);
        if (st.type === 'predict' && st.optionsAreOutput) {
          assert.equal(squash(st.options[st.answer]), squash(out), `${where}: answer is not the real output`);
          st.options.forEach((o, j) => { if (j !== st.answer) assert.notEqual(squash(o), squash(out), `${where}: two options match`); });
        }
      });
    }
  });

  test(`${sec.id}: exercises and boss are well formed`, () => {
    for (const x of sec.exercises || []) {
      assert.ok(x.id.startsWith(sec.id + '-'), x.id);
      assert.ok(x.title && x.ticket && Number.isInteger(x.xp), x.id);
      assert.ok(x.source || x.verify === true, `${x.id}: source or verify`);
      assert.equal((x.hints || []).length, 2, `${x.id}: 2 hints`);
      checkExercise(x, x.id);
    }
    const b = sec.boss;
    assert.ok(b, 'a boss');
    assert.equal(b.type, 'review');
    assert.ok(b.stages.length >= 3 && b.stages.length <= 4, 'boss has 3-4 parts');
    assert.equal((b.hints || []).length, 2, 'boss: 2 hints');
    assert.ok(b.source || b.verify === true);
    b.stages.forEach((s, i) => checkExercise(s, `${b.id} part ${i + 1}`));
  });

  if (sec.labOnly) {
    test(`${sec.id}: says it cannot be practiced in the app`, () => {
      const first = sec.lessons[0].steps[0];
      assert.equal(first.type, 'warning');
      assert.ok(first.md.includes(LAB_ONLY), 'first step carries the lab-only sentence');
      assert.ok(sec.summary.includes('lab'), 'summary mentions the lab');
    });
  }
}

test('sections 9 to 12 are marked lab-only', () => {
  for (const sec of sections) {
    if (sec.number >= 9 && sec.number <= 12) assert.ok(sec.labOnly, `${sec.id} must be labOnly`);
  }
});
