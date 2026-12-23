// Midterm and section exams: typed questions, graded on the result, no hints.
//
// Flow: intro -> one question at a time (a fresh terminal each) -> results.
// After each answer you see at once whether it was right, one good command and
// why, then tap Next. The score and pass rule come at the end. The in-progress draw is saved, so
// leaving the app does not re-roll the questions. Pass: 85% and at least one
// right answer for every lesson covered (engine/exams.js).
// Route: #/exam/<examId>, e.g. #/exam/s01-mid.
import { h, mount } from './dom.js';
import { mdBlock } from './markdown.js';
import { sectionOf } from '../engine/content.js';
import { newSimShell } from '../engine/sim.js';
import { applySetup, createLog, recordRun, grade, passed } from '../engine/grader.js';
import { awardExam, skipExam, saveExamProgress } from '../engine/xp.js';
import {
  PASS_PCT, FAILS_BEFORE_SKIP, findExam, examAvailable, testedLessons, drawQuestions, examSize, scoreExam, examPassed, finalOf,
} from '../engine/exams.js';
import { createTerminal } from './terminal.js';
import { strings } from '../ps/strings.js';
import { sourceLine } from './steps.js';
import { celebrate } from './celebrate.js';
import { shuffledOrder } from './shuffle.js';

export async function renderExam(view, ctx, [examId]) {
  const sec = await sectionOf(examId);
  const exam = findExam(sec, examId);
  if (!exam) { mount(view, h('p', {}, 'Exam not found.')); return; }
  const store = ctx.store;
  const rec = () => store.get().exams?.[exam.id] || {};
  const lessonTitle = (id) => sec.lessons.find((l) => l.id === id)?.title || id;
  const back = h('a', { class: 'back', href: `#/section/${sec.id}` }, `‹ ${sec.title}`);

  let questions = [];
  let i = 0;
  let results = {};
  let msgs = {};

  const byId = (id) => (sec.examBank || []).find((q) => q.id === id);

  // ------------------------------------------------------------ intro
  function intro() {
    const avail = examAvailable(store.get(), sec, exam);
    const r = rec();
    const n = examSize(sec, exam);
    const choiceOnly = (sec.examBank || []).every((q) => q.options);
    const textTyped = !sec.live && !choiceOnly;   // look-only section with type-the-command questions
    const resume = r.current && r.current.ids?.every(byId);
    mount(view, back,
      h('h1', {}, exam.title),
      h('div', { class: 'card' },
        h('p', {}, exam.kind === 'midterm'
          ? 'Pass this to unlock the second half of the lessons.'
          : 'Pass this to unlock the next section.'),
        h('ul', {},
          h('li', {}, textTyped ? `About ${n} questions. Some you pick, some you type. A typed answer is checked by the exact text of your command, because the practice terminal cannot run these commands.` : choiceOnly ? `About ${n} questions. You pick the answer: these lessons are look-only, so the exam tests that you can read and judge commands.` : `About ${n} questions. You type every answer in a terminal.`),
          h('li', {}, `Pass mark: ${PASS_PCT}%, and no lesson with two or more questions missed completely.`),
          h('li', {}, choiceOnly || textTyped ? 'No hints.' : 'No hints and no Show me. Any correct way of writing it counts.'),
          h('li', {}, 'After each answer you see at once if it was right, with a good command and why. At the end you see the score and the lessons to revisit.'),
          h('li', {}, 'A retake draws different questions where it can.'))),
      examPassed(store.get(), exam.id) && h('p', { class: 'small ok-text' }, r.passedAt
        ? `✓ Passed (best ${r.best}%). You can take it again for practice.`
        : '✓ Unlocked anyway. You can still pass it to earn the XP.'),
      !avail.ok && h('div', { class: 'note' }, avail.reason),
      avail.ok && h('div', { class: 'btn-row' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => start(resume) }, resume ? 'Resume exam' : 'Start exam'),
        resume && h('button', { class: 'btn ghost', type: 'button', onclick: () => { if (confirm('Throw away this attempt and start a new one?')) start(false); } }, 'New attempt')));
  }

  function start(resume) {
    if (resume) {
      const c = rec().current;
      questions = c.ids.map(byId);
      i = c.i; results = { ...c.results }; msgs = { ...c.msgs };
    } else {
      questions = drawQuestions(sec, exam, store.get());
      i = 0; results = {}; msgs = {};
      persist();
    }
    if (!questions.length) { mount(view, back, h('p', {}, 'This exam has no questions yet.')); return; }
    question();
  }

  const persist = () => saveExamProgress(store, exam.id, { ids: questions.map((q) => q.id), i, results, msgs });

  // ------------------------------------------------------------ one question
  /** A multiple-choice question (look-only sections): pick an answer, shown at the end. */
  function choiceQuestion() {
    const q = questions[i];
    const order = shuffledOrder(q.options.length);
    const buttons = order.map((j) => h('button', { type: 'button', class: 'option', onclick: () => {
      results[q.id] = j === q.answer;
      msgs[q.id] = j === q.answer ? [] : ['You picked: ' + q.options[j]];
      persist();
      showFeedback(q);
    } }, mdBlock(q.options[j], 'md inline')));
    mount(view, back,
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': questions.length, 'aria-valuenow': i + 1 },
        h('div', { class: 'progress-fill', style: `width:${((i + 1) / questions.length) * 100}%` })),
      h('p', { class: 'muted small' }, `${exam.title} · question ${i + 1} of ${questions.length}`),
      h('div', { class: 'yourturn' },
        h('p', { class: 'idea-label' }, 'Exam question'),
        mdBlock(q.q),
        q.code && h('div', { class: 'code-block' }, h('pre', { class: 'mono' }, q.code)),
        h('div', { class: 'options' }, buttons),
        h('p', { class: 'small muted' }, 'Tap an answer. You see at once whether it was right.')));
  }

  /** The right answer, why, and the source for one question (used right after answering and in the results). */
  const answerBlock = (q) => [
    q.options ? h('p', {}, h('strong', {}, 'Right answer: '), mdBlock(q.options[q.answer], 'md inline'))
      : [h('p', { class: 'small muted' }, 'One good answer:'), h('div', { class: 'sim-out' }, q.solution.join('\n'))],
    q.explain && mdBlock(q.explain),
    sourceLine(q),
  ];

  /** Shown right after an answer: right or wrong, the good answer, then Next. */
  function showFeedback(q) {
    const ok = !!results[q.id];
    const last = i + 1 >= questions.length;
    mount(view, back,
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': questions.length, 'aria-valuenow': i + 1 },
        h('div', { class: 'progress-fill', style: `width:${((i + 1) / questions.length) * 100}%` })),
      h('p', { class: 'muted small' }, `${exam.title} · question ${i + 1} of ${questions.length}`),
      h('div', { class: `feedback ${ok ? 'ok' : 'bad'}`, 'aria-live': 'polite' },
        h('strong', {}, ok ? '✓ Right' : '✗ Not quite')),
      h('div', { class: 'card' },
        mdBlock(q.task || q.q),
        q.code && h('div', { class: 'code-block' }, h('pre', { class: 'mono' }, q.code)),
        !ok && (msgs[q.id] || []).length > 0 && h('ul', {}, msgs[q.id].map((m) => h('li', {}, mdBlock(m, 'md inline')))),
        ...answerBlock(q)),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => { i++; persist(); question(); } },
          last ? 'See my score' : 'Next question')));
  }

  async function question() {
    if (i >= questions.length) { finish(); return; }
    const q = questions[i];
    if (results[q.id] !== undefined) { showFeedback(q); return; }   // resumed on the feedback screen: no second try
    if (q.options) { choiceQuestion(); return; }
    const setup = q.setup || sec.lessons.find((l) => l.id === q.lesson)?.setup;
    let sh; let log; let runs = 0;
    const termBox = h('div');
    const note = h('div', { 'aria-live': 'polite' });

    async function fresh() {
      sh = await newSimShell();
      applySetup(sh, setup);
      log = createLog();
      runs = 0;
      const term = createTerminal({ sh, onResult: (r, line) => { runs++; recordRun(log, r, line); } });
      mount(termBox, term.el);
      mount(note);
    }

    async function submit() {
      if (runs === 0 && !confirm('You have not run anything. Submit an empty answer?')) return;
      const ref = await newSimShell();
      applySetup(ref, setup);
      const res = grade({ checks: q.checks }, sh, log, (cmd) => ref.run(cmd).text);
      results[q.id] = passed(res);
      msgs[q.id] = res.filter((r) => !r.ok && !r.optional).map((r) => r.fail || r.label);
      persist();
      showFeedback(q);
    }

    await fresh();
    mount(view, back,
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': questions.length, 'aria-valuenow': i + 1 },
        h('div', { class: 'progress-fill', style: `width:${((i + 1) / questions.length) * 100}%` })),
      h('p', { class: 'muted small' }, `${exam.title} · question ${i + 1} of ${questions.length}`),
      h('div', { class: 'yourturn' },
        h('p', { class: 'idea-label' }, 'Exam question'),
        mdBlock(q.task),
        h('div', { class: 'terminal-banner' }, strings.banner),
        termBox,
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn primary', type: 'button', onclick: submit }, i + 1 < questions.length ? 'Submit and next' : 'Submit and finish'),
          h('button', { class: 'btn ghost', type: 'button', onclick: () => { if (confirm('Start this question over with a fresh machine?')) fresh(); } }, 'Start over')),
        note,
        h('p', { class: 'small muted' }, 'Run your command in the terminal first. Submit grades what the machine looks like and what you ran.')));
  }

  // ------------------------------------------------------------ results
  function finish() {
    const score = scoreExam(questions, results);
    const got = awardExam(store, exam, score, questions.map((q) => q.id), questions.filter((q) => !results[q.id]).map((q) => q.id));
    ctx.refreshBadges?.();
    const r = rec();
    const missed = questions.filter((q) => !results[q.id]);
    if (score.passed) celebrate(exam.kind === 'midterm' ? 'Midterm passed' : 'Section exam passed', got ? `+${got} XP` : '');
    const canSkip = !score.passed && (r.fails || 0) >= FAILS_BEFORE_SKIP && !examPassed(store.get(), exam.id);
    const nextHref = exam.kind === 'final' ? '#/learn' : `#/section/${sec.id}`;
    mount(view, back,
      h('h1', {}, score.passed ? 'Passed' : 'Not passed yet'),
      h('div', { class: `feedback ${score.passed ? 'ok' : 'bad'}` },
        h('strong', {}, `${score.right} of ${score.total} right · ${Math.round(score.pct)}%`),
        h('p', {}, score.passed
          ? (got ? `+${got} XP.` : 'Already earned.')
          : score.pct >= PASS_PCT
            ? `The pass mark is ${PASS_PCT}%, but a lesson that had two or more questions needs at least one right.`
            : `The pass mark is ${PASS_PCT}%.`)),
      h('h2', {}, 'By lesson'),
      h('ul', { class: 'check-list' }, Object.entries(score.lessons).map(([id, v]) =>
        h('li', { class: v.right === v.total ? 'ok' : 'bad' },
          `${v.right === v.total ? '✓' : '✗'} ${lessonTitle(id)} (${v.right}/${v.total}) `,
          v.right < v.total && h('a', { href: `#/lesson/${id}` }, 'Revisit')))),
      missed.length > 0 && h('h2', {}, 'What to fix'),
      ...missed.map((q) => h('div', { class: 'card' },
        h('p', { class: 'small muted' }, lessonTitle(q.lesson)),
        mdBlock(q.task || q.q),
        q.code && h('div', { class: 'code-block' }, h('pre', { class: 'mono' }, q.code)),
        (msgs[q.id] || []).length > 0 && h('ul', {}, msgs[q.id].map((m) => h('li', {}, mdBlock(m, 'md inline')))),
        ...answerBlock(q))),
      h('div', { class: 'btn-row' },
        score.passed
          ? h('a', { class: 'btn primary', href: nextHref }, exam.kind === 'final' ? 'Back to Learn' : 'Back to the section')
          : [
            h('button', { class: 'btn primary', type: 'button', onclick: () => start(false) }, 'Try again (new questions)'),
            h('a', { class: 'btn ghost', href: `#/section/${sec.id}` }, 'Go back to the lessons'),
          ],
        canSkip && h('button', { class: 'btn ghost', type: 'button', onclick: () => {
          if (confirm('Unlock anyway? It pays no XP and earns no badge. You can still pass the exam later.')) { skipExam(store, exam.id); location.hash = nextHref; }
        } }, 'Unlock anyway')),
      !score.passed && (r.fails || 0) < FAILS_BEFORE_SKIP && h('p', { class: 'small muted' },
        `Fail ${FAILS_BEFORE_SKIP} in a row and you can unlock the next part anyway. You have failed ${r.fails || 0}.`));
  }

  intro();
}
