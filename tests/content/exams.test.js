// Exam banks (midterm and section exams made of typed questions):
//  - structure: every exam covers lessons that have enough questions; ids are unique; ids start with the section id
//  - each question: reference answer passes, doing nothing fails, alternatives pass, wrong answers fail with the stated message
//  - typed questions (type in a terminal) are graded by running them; choice questions (options + answer) are used for
//    the look-only sections 9-12, which can never have typed questions
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { newShell } from '../ps/load.js';
import { applySetup, createLog, recordRun, grade, passed } from '../../src/engine/grader.js';
import { testedLessons, examSize, MAX_QUESTIONS } from '../../src/engine/exams.js';

const dir = new URL('../../content/', import.meta.url).pathname;
const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
const sections = index.sections.map((e) => JSON.parse(readFileSync(join(dir, e.file), 'utf8')));
const ids = new Set();
let total = 0;

for (const sec of sections) {
  if (!sec.exams && !sec.examBank) continue;

  test(`${sec.id}: exams are well formed`, () => {
    assert.ok(sec.live || sec.examBank.every((q) => q.options || q.checks.every((c) => c.kind === 'typed')), 'a non-live section may only have choice or text-graded (typed) questions');
    const kinds = sec.exams.map((e) => e.kind);
    assert.ok(kinds.includes('final'), 'a final exam');
    assert.ok(kinds.filter((k) => k === 'midterm').length <= 1 && kinds.filter((k) => k === 'final').length === 1);
    const lessonIds = sec.lessons.map((l) => l.id);
    for (const e of sec.exams) {
      assert.ok(e.id.startsWith(sec.id + '-') && !ids.has(e.id), 'exam id ' + e.id);
      ids.add(e.id);
      assert.ok(e.title && Number.isInteger(e.xp) && e.xp > 0);
      if (e.kind === 'midterm') {
        assert.ok(lessonIds.includes(e.after), 'midterm.after must be a lesson');
        assert.ok(lessonIds.indexOf(e.after) < lessonIds.length - 1, 'a midterm must leave lessons for the second half');
      }
      const per = e.perLesson || 2;
      const asked = examSize(sec, e);
      assert.ok(asked <= MAX_QUESTIONS, `${e.id} asks ${asked} questions`);
      assert.ok(asked >= 7, `${e.id} asks only ${asked} questions: with 85% to pass that is too few to be meaningful`);
      for (const l of testedLessons(sec, e)) {
        const n = sec.examBank.filter((q) => q.lesson === l).length;
        assert.ok(n >= per + 1, `lesson ${l} needs at least ${per + 1} bank questions (has ${n}) so a retake differs`);
      }
    }
  });

  for (const q of sec.examBank) {
    total++;
    if (q.options) {
      test(`${sec.id} exam question ${q.id}: choice question is well formed`, () => {
        assert.ok(q.id.startsWith(sec.id + '-') && !ids.has(q.id), 'unique id starting with the section id');
        ids.add(q.id);
        assert.ok(sec.lessons.some((l) => l.id === q.lesson), 'q.lesson must be a lesson of this section');
        assert.ok(q.q && q.explain, 'question and explanation');
        assert.ok(q.source || q.verify === true, 'source or verify');
        assert.ok(Array.isArray(q.options) && q.options.length >= 3 && q.options.length <= 5, '3 to 5 options');
        assert.ok(new Set(q.options).size === q.options.length, 'options must differ');
        assert.ok(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length, 'answer index');
        assert.ok(!q.checks, 'a choice question has no checks');
      });
      continue;
    }
    assert.ok(!sec.labOnly || q.checks.every((c) => c.kind === 'typed'), `${q.id}: look-only sections can only have choice questions or text-graded (typed) ones`);
    const lesson = sec.lessons.find((l) => l.id === q.lesson);
    const setup = q.setup || lesson?.setup;
    const where = `${sec.id} exam question ${q.id}`;
    const attempt = (cmds) => {
      const sh = newShell(); applySetup(sh, setup);
      const log = createLog();
      for (const c of cmds) recordRun(log, sh.run(c), c);
      const ref = newShell(); applySetup(ref, setup);
      return grade({ checks: q.checks }, sh, log, (cmd) => ref.run(cmd).text);
    };
    const messages = (res) => res.filter((r) => !r.ok && !r.optional).map((r) => r.fail || r.label).join(' | ').toLowerCase();

    test(`${where}: is well formed`, () => {
      assert.ok(q.id.startsWith(sec.id + '-') && !ids.has(q.id), 'unique id starting with the section id');
      ids.add(q.id);
      assert.ok(lesson, 'q.lesson must be a lesson of this section');
      assert.ok(q.task && q.explain && Array.isArray(q.solution) && q.solution.length, 'task, explain, solution');
      assert.ok(q.source || q.verify === true, 'source or verify');
      for (const c of q.checks) assert.ok(c.label && c.fail, 'each check needs a label and a fail message');
      assert.ok(!q.task.includes(q.solution[0]), 'the task must not contain the solution');
      assert.ok(q.wrong.length >= 2 && q.alternatives.length >= 1, '2 wrong answers and 1 alternative');
    });
    test(`${where}: the solution runs without an error and does not use simulator-only notes`, { skip: q.checks.every((c) => c.kind === 'typed') && 'graded on its text only' }, () => {
      for (const cmds of [q.solution, ...q.alternatives]) {
        const sh = newShell(); applySetup(sh, setup);
        for (const c of cmds) {
          const r = sh.run(c);
          assert.ok((q.allowError || !r.hadError) && !r.parseError, `"${c}" errored: ${r.text}`);
          assert.ok(!r.text.includes('[Simulator]') || q.simNote, `"${c}" prints a [Simulator] note`);
        }
      }
    });
    test(`${where}: the solution passes, doing nothing fails`, () => {
      assert.ok(passed(attempt(q.solution)), JSON.stringify(attempt(q.solution)));
      assert.ok(!passed(attempt([])));
    });
    q.alternatives.forEach((alt, k) => test(`${where}: alternative ${k + 1} passes (${alt.join(' ; ').slice(0, 50)})`, () => {
      assert.ok(passed(attempt(alt)), JSON.stringify(attempt(alt)));
    }));
    q.wrong.forEach((w, k) => test(`${where}: wrong answer ${k + 1} fails with the right message (${w.run.join(' ; ').slice(0, 50)})`, () => {
      const res = attempt(w.run);
      assert.ok(!passed(res), 'a wrong answer must not pass');
      assert.ok(messages(res).includes(w.says.toLowerCase()), `message should mention "${w.says}", got: ${messages(res)}`);
    }));
  }
}

test('sections 9 to 12 (lab only): choice questions, or typed ones graded on the text only', () => {
  for (const sec of sections) if (sec.labOnly) for (const q of sec.examBank || []) assert.ok(q.options ? !q.checks : q.checks.every((c) => c.kind === 'typed'), q.id);
});
test('there are exam questions to check', () => { assert.ok(total >= 1); });
