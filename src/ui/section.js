// Section screen: list of lessons (and later quiz, PBQs, boss, Spot the Danger).
import { h, mount } from './dom.js';
import { loadSection } from '../engine/content.js';
import { lessonStatus, sectionStatuses } from '../engine/progress.js';
import { loadAllSections } from '../engine/content.js';
import { stars } from '../engine/gamify.js';
import { midtermOf, finalOf, lessonLocked, examAvailable, examPassed } from '../engine/exams.js';

const ICON = { new: '○', 'in-progress': '◐', done: '●', locked: '🔒' };

export async function renderSection(view, ctx, [sectionId]) {
  const sec = await loadSection(sectionId);
  const state = ctx.store.get();

  // A section is shut until the one before it is done (lessons and final exam).
  const all = await loadAllSections();
  if (sectionStatuses(state, all).find((x) => x.id === sec.id)?.status === 'locked') {
    mount(view, h('a', { class: 'back', href: '#/learn' }, '‹ Learn'), h('h1', {}, '🔒 Locked'),
      h('p', {}, 'Finish the previous section, including its section exam, to unlock this one.'));
    return;
  }
  const mid = midtermOf(sec);
  const fin = finalOf(sec);
  const midIndex = mid ? sec.lessons.findIndex((l) => l.id === mid.after) : -1;
  const examRow = (e) => {
    const av = examAvailable(state, sec, e);
    const r = state.exams?.[e.id];
    const st = examPassed(state, e.id) ? 'done' : av.ok ? 'new' : 'locked';
    const sub = r?.passedAt ? `Passed · best ${r.best}%` : r?.skippedAt ? 'Unlocked anyway' : st === 'locked' ? av.reason : (r?.attempts ? `Best ${r.best}% · ${r.attempts} attempt${r.attempts > 1 ? 's' : ''}` : `Pass mark 85% · ${e.xp} XP`);
    return row(`#/exam/${e.id}`, st, `${e.kind === 'midterm' ? 'Midterm' : 'Section exam'}: ${e.title}`, sub);
  };

  mount(view,
    h('a', { class: 'back', href: '#/learn' }, '‹ Learn'),
    h('h1', {}, `${sec.display || sec.number}. ${sec.title}`),
    stars(state, sec) > 0 && h('p', { class: 'stars', title: 'Mastery: pass = 1 star, 90%+ = 2, 90%+ on the first try with no Show me = 3' }, '★'.repeat(stars(state, sec)) + '☆'.repeat(3 - stars(state, sec)) + ' mastery'),
    sec.summary && h('p', { class: 'muted' }, sec.summary),
    h('h2', {}, 'Lessons'),
    h('ol', { class: 'list' },
      sec.lessons.map((l, n) => {
        const locked = lessonLocked(state, sec, n);
        const st = locked ? 'locked' : lessonStatus(state, l);
        const step = state.lessons[l.id]?.step ?? 0;
        return [row(locked ? null : `#/lesson/${l.id}`, st, l.title,
          locked ? 'Pass the midterm to unlock' : st === 'in-progress' ? `Step ${step + 1} of ${l.steps.length}` : `${l.steps.length} steps`),
        n === midIndex && mid && examRow(mid)];
      }),
      fin && examRow(fin)),
    (sec.quiz?.length || sec.danger?.length || sec.exercises?.length) && h('h2', {}, 'Practice'),
    h('ol', { class: 'list' },
      sec.quiz?.length && (() => {
        const q = state.quizzes[`${sec.id}-quiz`];
        return row(`#/quiz/${sec.id}`, q ? (q.best === sec.quiz.length ? 'done' : 'in-progress') : 'new', 'Quiz',
          q ? `Best ${q.best} of ${sec.quiz.length}` : `${sec.quiz.length} questions`);
      })(),
      (sec.pbqs || []).map((p) => {
        const r = state.pbqs[p.id];
        return row(`#/pbq/${p.id}`, r?.doneAt ? 'done' : 'new', `Ticket: ${p.title}`, r?.doneAt ? 'Solved' : `${p.xp} XP`);
      }),
      (sec.exercises || []).map((x) => {
        const r = state.pbqs[x.id];
        const label = x.type === 'order' ? 'Order the steps' : 'Fix the script';
        return row(`#/ex/${x.id}`, r?.doneAt ? 'done' : 'new', `${label}: ${x.title}`, r?.doneAt ? 'Solved' : `${x.xp} XP`);
      }),
      (sec.danger || []).map((d) => {
        const r = state.danger[d.id];
        return row(`#/danger/${d.id}`, r?.doneAt ? 'done' : 'new', `Spot the Danger: ${d.title}`, r?.doneAt ? `Best ${r.best} of ${d.xp} XP` : `${d.xp} XP`);
      }),
      sec.boss && (() => {
        const r = state.bosses[sec.boss.id];
        return row(`#/boss/${sec.id}`, r?.doneAt ? 'done' : 'new', `Boss: ${sec.boss.title}`, r?.doneAt ? 'Solved' : `${sec.boss.xp} XP`);
      })()));
}

function row(href, st, title, sub) {
  return h('li', {},
    h(href ? 'a' : 'div', { class: `row ${st}`, ...(href ? { href } : { 'aria-disabled': 'true' }) },
      h('span', { class: 'node-icon', 'aria-hidden': 'true' }, ICON[st]),
      h('span', { class: 'node-text' },
        h('span', { class: 'node-title' }, title),
        h('span', { class: 'node-sub' }, sub))));
}
