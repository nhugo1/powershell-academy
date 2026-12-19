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
        return h('li', {},
          h('a', { class: `row ${st}`, href: `#/lesson/${l.id}` },
            h('span', { class: 'node-icon', 'aria-hidden': 'true' }, ICON[st]),
            h('span', { class: 'node-text' },
              h('span', { class: 'node-title' }, l.title),
              h('span', { class: 'node-sub' },
                st === 'in-progress' ? `Step ${step + 1} of ${l.steps.length}` : `${l.steps.length} steps`))));
      })));
}
