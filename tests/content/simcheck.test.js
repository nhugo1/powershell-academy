// Content is checked against the simulator, so lessons cannot drift from it:
//  - every code step in a live section runs without a simulator limitation
//  - every simulated "Predict the output" answer IS the simulator's output
//  - every PBQ: the given solution passes, doing nothing fails
//  - quizzes, PBQs and bosses have sources, valid answers and ids
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { newShell } from '../ps/load.js';
import { normalizeOutput } from '../../src/ps/format.js';
import { applySetup, createLog, recordRun, grade, passed } from '../../src/engine/grader.js';

const dir = new URL('../../content/', import.meta.url).pathname;
const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
const sections = index.sections.map((e) => JSON.parse(readFileSync(join(dir, e.file), 'utf8')));

const shellWith = (setup) => { const sh = newShell(); applySetup(sh, setup); return sh; };
const squash = (s) => normalizeOutput(s).replace(/\s+/g, ' ');

for (const sec of sections) {
  const items = [...(sec.quiz || []), ...(sec.pbqs || []), ...(sec.boss ? [sec.boss] : [])];

  test(`${sec.id}: quiz, PBQs and boss are well formed`, () => {
    const ids = new Set();
    for (const it of items) {
      assert.ok(it.id && !ids.has(it.id), 'duplicate or missing id ' + it.id);
      assert.ok(it.id.startsWith(sec.id + '-'), `${it.id} must start with ${sec.id}-`);
      ids.add(it.id);
      assert.ok(it.source || it.verify === true, `${it.id} has neither source nor verify`);
    }
    for (const q of sec.quiz || []) {
      assert.ok(q.options.length >= 2 && q.answer >= 0 && q.answer < q.options.length, q.id);
    }
    if (sec.quiz) assert.ok(sec.quiz.length >= 5 && sec.quiz.length <= 8, `${sec.id}: quiz needs 5-8 questions`);
  });

  // Spot the Danger scripts: every script needs risky lines, and each risky
  // line needs an explanation and a well-formed question.
  for (const d of sec.danger || []) {
    test(`${d.id}: Spot the Danger script is well formed`, () => {
      assert.ok(d.id.startsWith(sec.id + '-'), 'id prefix');
      assert.ok(d.source || d.verify, 'source or verify');
      assert.ok(d.title && d.intro && d.takeaway, 'title, intro, takeaway');
      assert.ok(Number.isInteger(d.xp) && d.xp > 0, 'xp');
      const risky = d.lines.filter((l) => l.risk);
      assert.ok(risky.length >= 1, 'at least one risky line');
      assert.ok(d.lines.length > risky.length, 'at least one safe line');
      for (const l of d.lines) {
        assert.ok(l.risk === null || l.risk === undefined || l.risk === 'high' || l.risk === 'medium', `risk value: ${l.risk}`);
        if (!l.risk) continue;
        assert.ok(l.why, `why for: ${l.code}`);
        assert.ok(l.q && l.q.q && l.q.options.length >= 3 && l.q.answer >= 0 && l.q.answer < l.q.options.length, `question for: ${l.code}`);
      }
    });
  }

  if (!sec.live) continue;

  for (const l of sec.lessons) {
    l.steps.forEach((st, i) => {
      if (st.type === 'code' && st.tryIt !== false) {
        test(`${l.id} step ${i + 1}: "${st.code}" runs in the simulator`, () => {
          const r = shellWith(l.setup).run(st.code);
          assert.ok(!r.parseError || st.expectError, r.text);
          assert.doesNotMatch(r.text, /\[Simulator\]|Internal simulator error/, r.text);
        });
      }
      if (st.type === 'predict') {
        test(`${l.id} step ${i + 1}: predict answer`, () => {
          assert.ok(st.answer >= 0 && st.answer < st.options.length);
          if (!st.simulated) return;
          const r = shellWith(st.setup || l.setup).run(st.code);
          assert.equal(squash(st.options[st.answer]), squash(r.text));
          st.options.forEach((o, j) => { if (j !== st.answer) assert.notEqual(squash(o), squash(r.text), 'two options match'); });
        });
      }
    });
  }

  for (const p of [...(sec.pbqs || []), ...(sec.boss ? [sec.boss] : [])].filter((x) => x.type !== 'review')) { // review bosses are order/fix chains, not terminal tickets
    const attempt = (cmds) => {
      const sh = shellWith(p.setup);
      const log = createLog();
      for (const c of cmds) recordRun(log, sh.run(c), c);
      const ref = shellWith(p.setup);
      return grade(p, sh, log, (cmd) => ref.run(cmd).text);
    };
    test(`${p.id}: the solution passes`, () => {
      for (const sol of [p.solution, ...(p.alsoAccept || [])]) {
        const res = attempt(sol);
        assert.ok(passed(res), `${sol.join(' ; ')}\n${JSON.stringify(res)}`);
      }
    });
    test(`${p.id}: doing nothing does not pass`, () => {
      assert.ok(!passed(attempt([])));
    });
    test(`${p.id}: has 2 hints and xp`, () => {
      assert.equal(p.hints.length, 2);
      assert.ok(p.xp > 0);
    });
  }
}
