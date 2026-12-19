// Section screen: list of lessons (and later quiz, PBQs, boss, Spot the Danger).
import { h, mount } from './dom.js';
import { loadSection } from '../engine/content.js';
import { lessonStatus } from '../engine/progress.js';

const ICON = { new: '○', 'in-progress': '◐', done: '●' };

export async function renderSection(view, ctx, [sectionId]) {
  const sec = await loadSection(sectionId);
  const state = ctx.store.get();

  mount(view,
    h('a', { class: 'back', href: '#/learn' }, '‹ Learn'),
    h('h1', {}, `${sec.number}. ${sec.title}`),
    sec.summary && h('p', { class: 'muted' }, sec.summary),
    h('h2', {}, 'Lessons'),
    h('ol', { class: 'list' },
      sec.lessons.map((l) => {
        const st = lessonStatus(state, l);
        const step = state.lessons[l.id]?.step ?? 0;
        return row(`#/lesson/${l.id}`, st, l.title,
          st === 'in-progress' ? `Step ${step + 1} of ${l.steps.length}` : `${l.steps.length} steps`);
      })),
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
    h('a', { class: `row ${st}`, href },
      h('span', { class: 'node-icon', 'aria-hidden': 'true' }, ICON[st]),
      h('span', { class: 'node-text' },
        h('span', { class: 'node-title' }, title),
        h('span', { class: 'node-sub' }, sub))));
}
