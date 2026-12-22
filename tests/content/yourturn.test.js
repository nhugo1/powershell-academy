// "Your turn" steps (lesson steps the learner solves by typing):
//  - well formed: id, task, checks, two hints, a solution, an explanation, a source
//  - never in the lab-only sections 9 to 12
//  - the reference solution passes, doing nothing fails
//  - other correct ways of writing it ("alternatives") pass
//  - common wrong answers ("wrong") fail, and the message the learner sees says what is off
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { newShell } from '../ps/load.js';
import { applySetup, createLog, recordRun, grade, passed } from '../../src/engine/grader.js';

const dir = new URL('../../content/', import.meta.url).pathname;
const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
const sections = index.sections.map((e) => JSON.parse(readFileSync(join(dir, e.file), 'utf8')));

const seen = new Set();
let total = 0;

for (const sec of sections) {
  for (const l of sec.lessons) {
    l.steps.forEach((st, i) => {
      if (st.type !== 'yourturn') return;
      total++;
      const where = `${l.id} step ${i + 1} (${st.id})`;
      const setup = st.setup || l.setup;

      // What the learner would do: run each line, then press Check.
      const attempt = (cmds) => {
        const sh = newShell();
        applySetup(sh, setup);
        const log = createLog();
        for (const c of cmds) recordRun(log, sh.run(c), c);
        const ref = newShell();
        applySetup(ref, setup);
        return grade({ checks: st.checks }, sh, log, (cmd) => ref.run(cmd).text);
      };
      const messages = (res) => res.filter((r) => !r.ok && !r.optional).map((r) => r.fail || r.label).join(' | ').toLowerCase();

      test(`${where}: is well formed`, () => {
        assert.ok(st.id && st.id.startsWith(sec.id + '-'), 'id must start with the section id');
        assert.ok(!seen.has(st.id), 'duplicate id ' + st.id);
        seen.add(st.id);
        assert.ok(sec.live || st.checks.every((c) => c.kind === 'typed'), 'a section that is not live may only have text-graded (typed) tasks');
        assert.ok(st.title && st.task && st.explain, 'title, task, explain');
        assert.ok(st.source || st.verify === true, 'source or verify');
        assert.ok(Array.isArray(st.checks) && st.checks.length >= 1, 'checks');
        assert.equal((st.hints || []).length, 2, 'two hints');
        assert.ok(Array.isArray(st.solution) && st.solution.length >= 1, 'solution');
        assert.ok(Number.isInteger(st.xp) && st.xp > 0, 'xp');
        for (const c of st.checks) assert.ok(c.label && c.fail, `every check needs a label and a fail message: ${JSON.stringify(c)}`);
        // The task must not hand over the answer: the solution text is not in the task.
        assert.ok(!st.task.includes(st.solution[0]), 'the task must not contain the solution');
      });

      test(`${where}: the solution passes`, () => {
        const res = attempt(st.solution);
        assert.ok(passed(res), JSON.stringify(res));
      });

      test(`${where}: doing nothing does not pass`, () => {
        assert.ok(!passed(attempt([])));
      });

      (st.alternatives || []).forEach((alt, k) => {
        test(`${where}: alternative ${k + 1} passes (${alt.join(' ; ').slice(0, 50)})`, () => {
          const res = attempt(alt);
          assert.ok(passed(res), JSON.stringify(res));
        });
      });

      (st.wrong || []).forEach((w, k) => {
        test(`${where}: wrong answer ${k + 1} fails with the right message (${w.run.join(' ; ').slice(0, 50)})`, () => {
          const res = attempt(w.run);
          assert.ok(!passed(res), 'a wrong answer must not pass');
          assert.ok(messages(res).includes(w.says.toLowerCase()), `message should mention "${w.says}", got: ${messages(res)}`);
        });
      });

      test(`${where}: has at least one wrong answer and one alternative tested`, () => {
        assert.ok((st.wrong || []).length >= 2, 'at least 2 wrong answers');
        assert.ok((st.alternatives || []).length >= 1, 'at least 1 alternative');
      });
    });
  }
}

test('sections 9 to 12: typing tasks are graded on the text only', () => {
  for (const sec of sections) {
    if (sec.number >= 9 && sec.number <= 12) {
      for (const l of sec.lessons) for (const st of l.steps) if (st.type === 'yourturn') assert.ok(st.checks.every((c) => c.kind === 'typed'), `${st.id} must be graded on text`);
    }
  }
});

test('there are Your turn steps to check', () => { assert.ok(total >= 1); });
