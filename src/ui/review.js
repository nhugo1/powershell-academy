// Review tab: questions you missed come back after 1, 3 and 7 days.
// Multiple-choice quiz questions, typed exam questions and Your turn steps
// (the ones you needed Show me for) all come back here.
import { h, mount } from './dom.js';
import { mdBlock } from './markdown.js';
import { sectionOf } from '../engine/content.js';
import { dueReviews, nextDue, pickDrill, BOX_DAYS } from '../engine/gamify.js';
import { awardReview, awardDrill } from '../engine/xp.js';
import { loadAllSections } from '../engine/content.js';
import { shuffledOrder } from './shuffle.js';
import { sourceLine } from './steps.js';
import { fmtDate } from '../state/backup.js';
import { newSimShell } from '../engine/sim.js';
import { applySetup, createLog, recordRun, grade, passed } from '../engine/grader.js';
import { createTerminal } from './terminal.js';
import { strings } from '../ps/strings.js';

/** Find a quiz question by id (its section comes from the id prefix). */
async function findQuestion(id) {
  try {
    const sec = await sectionOf(id);
    const q = (sec.quiz || []).find((x) => x.id === id);
    if (q) return { q, sec };
    const t = (sec.examBank || []).find((x) => x.id === id);
    if (t) return { q: t, sec, typed: !!t.checks, setup: t.setup || sec.lessons.find((l) => l.id === t.lesson)?.setup };
    for (const l of sec.lessons) {
      const y = l.steps.find((st) => st.type === 'yourturn' && st.id === id);
      if (y) return { q: { ...y, q: y.task }, sec, typed: true, setup: y.setup || l.setup };
    }
    return null;
  } catch { return null; }
}

export async function renderReview(view, ctx) {
  return run(view, ctx, dueReviews(ctx.store.get(), Date.now()), false);
}

/** Daily drill: a few typed items from lessons you have finished, oldest practice first. */
export async function renderDrill(view, ctx) {
  const ids = pickDrill(ctx.store.get(), await loadAllSections(), 6);
  return run(view, ctx, ids, true);
}

async function run(view, ctx, ids, drill) {
  const title = drill ? 'Daily drill' : 'Review';
  const items = (await Promise.all(ids.map(findQuestion))).filter(Boolean);
  let k = 0;
  let right = 0;
  let xp = 0;

  function empty() {
    if (drill) {
      mount(view, h('h1', {}, 'Daily drill'),
        h('p', {}, 'Nothing to drill yet.'),
        h('p', { class: 'muted small' }, 'The drill mixes typed questions from lessons you have finished. Finish a lesson with a Your turn step, then come back.'),
        h('a', { class: 'btn', href: '#/learn' }, 'Back to Learn'));
      return;
    }
    const s = ctx.store.get();
    const waiting = Object.keys(s.review).length;
    const nd = nextDue(s, Date.now());
    mount(view,
      h('h1', {}, title),
      h('p', {}, waiting ? 'Nothing due right now.' : 'Nothing to review.'),
      h('p', { class: 'muted small' }, waiting
        ? `${waiting} question${waiting > 1 ? 's' : ''} waiting. Next one is due ${fmtDate(nd)}.`
        : 'Questions you miss in a quiz or exam, and Your turn steps where you used Show me, come back here after 1 day. Answer right and they return after 3 days, then 7, then they are done.'),
      h('a', { class: 'btn', href: '#/learn' }, 'Back to Learn'));
  }

  /** A typed question: a fresh terminal, graded when you press Check. */
  async function typedQuestion() {
    const { q, sec, setup } = items[k];
    const box = ctx.store.get().review[q.id]?.box || 1;
    const sh = await newSimShell();
    applySetup(sh, setup);
    const log = createLog();
    let runs = 0;
    const term = createTerminal({ sh, onResult: (r, line) => { runs++; recordRun(log, r, line); } });
    const fb = h('div', { 'aria-live': 'polite' });
    const next = h('button', { class: 'btn primary hidden', onclick: () => { k++; k < items.length ? question() : end(); } },
      k === items.length - 1 ? 'Finish' : 'Next');
    const check = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      if (!runs) { mount(fb, h('div', { class: 'note' }, 'Run your command in the terminal first.')); return; }
      const ref = await newSimShell();
      applySetup(ref, setup);
      const res = grade({ checks: q.checks }, sh, log, (cmd) => ref.run(cmd).text);
      const ok = passed(res);
      const r = drill ? awardDrill(ctx.store, q.id, ok) : awardReview(ctx.store, q.id, ok);
      if (ok) right++;
      xp += r.got;
      check.disabled = true;
      const when = drill ? (ok ? 'Good: it goes to the back of the drill line.' : 'It joins your Review queue: back tomorrow.')
        : r.outcome === 'graduated' ? 'Learned: it leaves the Review queue.'
        : r.outcome === 'promoted' ? `Comes back in ${BOX_DAYS[box + 1]} days.` : 'Comes back tomorrow.';
      mount(fb, h('div', { class: `feedback ${ok ? 'ok' : 'bad'}` },
        h('strong', {}, ok ? 'Correct. ' : 'Not quite. '), h('span', { class: 'small' }, when),
        !ok && h('ul', {}, res.filter((x) => !x.ok && !x.optional).map((x) => h('li', {}, mdBlock(x.fail || x.label, 'md inline')))),
        !ok && h('p', { class: 'small muted' }, 'One good answer:'),
        !ok && h('div', { class: 'sim-out' }, q.solution.join('\n')),
        q.explain && mdBlock(q.explain)));
      next.classList.remove('hidden');
    } }, 'Check');
    mount(view,
      h('h1', {}, title),
      h('div', { class: 'progress' }, h('div', { class: 'progress-fill', style: `width:${(k / items.length) * 100}%` })),
      h('p', { class: 'muted small' }, `${k + 1} of ${items.length} · typed · from Section ${sec.display || sec.number}: ${sec.title}`),
      mdBlock(q.task),
      h('div', { class: 'terminal-banner' }, strings.banner),
      term.el, h('div', { class: 'btn-row' }, check), fb, sourceLine(q), next);
  }

  function question() {
    if (items[k].typed) { typedQuestion(); return; }
    const { q, sec } = items[k];
    const box = ctx.store.get().review[q.id]?.box || 1;
    const order = shuffledOrder(q.options.length);
    const fb = h('div', { 'aria-live': 'polite' });
    const next = h('button', { class: 'btn primary hidden', onclick: () => { k++; k < items.length ? question() : end(); } },
      k === items.length - 1 ? 'Finish' : 'Next');
    const buttons = order.map((j) => h('button', { type: 'button', class: 'option', onclick: () => {
      const ok = j === q.answer;
      const r = drill ? awardDrill(ctx.store, q.id, ok) : awardReview(ctx.store, q.id, ok);
      if (ok) right++;
      xp += r.got;
      buttons.forEach((b, n) => { b.disabled = true; if (order[n] === q.answer) b.classList.add('right'); else if (order[n] === j) b.classList.add('wrong'); });
      const when = drill ? (ok ? 'Good: it goes to the back of the drill line.' : 'It joins your Review queue: back tomorrow.')
        : r.outcome === 'graduated' ? 'Learned: it leaves the Review queue.'
        : r.outcome === 'promoted' ? `Comes back in ${BOX_DAYS[box + 1]} days.` : 'Comes back tomorrow.';
      mount(fb, h('div', { class: `feedback ${ok ? 'ok' : 'bad'}` },
        h('strong', {}, ok ? 'Correct. ' : 'Not quite. '), h('span', { class: 'small' }, when), q.explain && mdBlock(q.explain)));
      next.classList.remove('hidden');
    } }, mdBlock(q.options[j], 'md inline')));
    mount(view,
      h('h1', {}, title),
      h('div', { class: 'progress' }, h('div', { class: 'progress-fill', style: `width:${(k / items.length) * 100}%` })),
      h('p', { class: 'muted small' }, `${k + 1} of ${items.length} · from Section ${sec.display || sec.number}: ${sec.title}`),
      mdBlock(q.q),
      q.code && h('div', { class: 'code-block' }, h('pre', { class: 'mono' }, q.code)),
      h('div', { class: 'options' }, buttons),
      fb, sourceLine(q), next);
  }

  function end() {
    mount(view,
      h('h1', {}, `${title} done`),
      h('p', { class: 'stat-num' }, `${right} / ${items.length}`),
      h('p', {}, xp ? `+${xp} XP` : 'Missed ones come back tomorrow.'),
      h('a', { class: 'btn primary', href: '#/learn' }, 'Back to Learn'));
    ctx.refreshBadges?.();
  }

  // Items whose question no longer exists in the content are skipped quietly.
  if (!items.length) empty(); else question();
}
