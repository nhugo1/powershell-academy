// Learn tab: the vertical skill path, grouped into parts.
import { h, mount } from './dom.js';
import { loadIndex, loadAllSections } from '../engine/content.js';
import { sectionStatuses } from '../engine/progress.js';
import { banners } from './banners.js';
import { rankFor, currentStreak, dueReviews } from '../engine/gamify.js';

const STATUS_LABEL = { locked: 'Locked', new: 'Start', 'in-progress': 'In progress', done: 'Done' };
const STATUS_ICON = { locked: '🔒', new: '○', 'in-progress': '◐', done: '●' };

export async function renderLearn(view, ctx) {
  const idx = await loadIndex();
  const sections = await loadAllSections();
  const state = ctx.store.get();
  const statuses = new Map(sectionStatuses(state, sections).map((s) => [s.id, s.status]));

  const parts = idx.parts.map((part) => {
    const secs = sections.filter((s) => s.part === part.id);
    return h('section', { class: 'part' },
      h('h2', { class: 'part-title' }, `Part ${part.id}: ${part.title}`),
      part.note && h('p', { class: 'muted small' }, part.note),
      h('ol', { class: 'path' },
        secs.map((sec) => {
          const st = statuses.get(sec.id);
          const n = sec.lessons.length;
          const done = sec.lessons.filter((l) => state.lessons[l.id]?.done).length;
          const inner = [
            h('span', { class: 'node-icon', 'aria-hidden': 'true' }, STATUS_ICON[st]),
            h('span', { class: 'node-text' },
              h('span', { class: 'node-title' }, `${sec.display || sec.number}. ${sec.title}`),
              h('span', { class: 'node-sub' }, `${STATUS_LABEL[st]} · ${done}/${n} lessons`)),
          ];
          return h('li', { class: `node ${st}` },
            st === 'locked'
              ? h('div', { class: 'node-btn', 'aria-disabled': 'true' }, inner)
              : h('a', { class: 'node-btn', href: `#/section/${sec.id}` }, inner));
        })),
      secs.length === 0 && h('p', { class: 'muted small' }, 'Coming in a later update.'));
  });

  mount(view,
    banners(ctx),
    h('h1', {}, 'Learn'),
    h('p', { class: 'muted' }, 'From zero PowerShell to reading and auditing real admin scripts.'),
    statusRow(state),
    parts);
}

/** Rank, streak and due reviews at a glance. */
function statusRow(state) {
  const now = Date.now();
  const due = dueReviews(state, now).length;
  return h('div', { class: 'status-row' },
    h('a', { class: 'pill', href: '#/profile' }, `🎖️ ${rankFor(state.xp, state.stats?.grindXp || 0).name} · ${state.xp} XP`),
    h('a', { class: 'pill', href: '#/profile' }, `🔥 ${currentStreak(state, now)} day${currentStreak(state, now) === 1 ? '' : 's'}`),
    due > 0 && h('a', { class: 'pill accent', href: '#/review' }, `🔁 ${due} to review`),
    h('a', { class: 'pill', href: '#/drill' }, '🏋 Daily drill'));
}
