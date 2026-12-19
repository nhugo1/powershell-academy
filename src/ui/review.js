// Review tab: quiz questions you missed come back after 1, 3 and 7 days.
import { h, mount } from './dom.js';
import { mdBlock } from './markdown.js';
import { sectionOf } from '../engine/content.js';
import { dueReviews, nextDue, BOX_DAYS } from '../engine/gamify.js';
import { awardReview } from '../engine/xp.js';
import { shuffledOrder } from './shuffle.js';
import { sourceLine } from './steps.js';
import { fmtDate } from '../state/backup.js';

/** Find a quiz question by id (its section comes from the id prefix). */
async function findQuestion(id) {
  try {
    const sec = await sectionOf(id);
    const q = (sec.quiz || []).find((x) => x.id === id);
    return q ? { q, sec } : null;
  } catch { return null; }
}

export async function renderReview(view, ctx) {
  const ids = dueReviews(ctx.store.get(), Date.now());
  const items = (await Promise.all(ids.map(findQuestion))).filter(Boolean);
  let k = 0;
  let right = 0;
  let xp = 0;

  function empty() {
    const s = ctx.store.get();
    const waiting = Object.keys(s.review).length;
    const nd = nextDue(s, Date.now());
    mount(view,
      h('h1', {}, 'Review'),
      h('p', {}, waiting ? 'Nothing due right now.' : 'Nothing to review.'),
      h('p', { class: 'muted small' }, waiting
        ? `${waiting} question${waiting > 1 ? 's' : ''} waiting. Next one is due ${fmtDate(nd)}.`
        : 'Questions you miss in a quiz come back here after 1 day. Answer right and they return after 3 days, then 7, then they are done.'),
      h('a', { class: 'btn', href: '#/learn' }, 'Back to Learn'));
  }

  function question() {
    const { q, sec } = items[k];
    const box = ctx.store.get().review[q.id]?.box || 1;
    const order = shuffledOrder(q.options.length);
    const fb = h('div', { 'aria-live': 'polite' });
    const next = h('button', { class: 'btn primary hidden', onclick: () => { k++; k < items.length ? question() : end(); } },
      k === items.length - 1 ? 'Finish' : 'Next');
    const buttons = order.map((j) => h('button', { type: 'button', class: 'option', onclick: () => {
      const ok = j === q.answer;
      const r = awardReview(ctx.store, q.id, ok);
      if (ok) right++;
      xp += r.got;
      buttons.forEach((b, n) => { b.disabled = true; if (order[n] === q.answer) b.classList.add('right'); else if (order[n] === j) b.classList.add('wrong'); });
      const when = r.outcome === 'graduated' ? 'Learned: it leaves the Review queue.'
        : r.outcome === 'promoted' ? `Comes back in ${BOX_DAYS[box + 1]} days.` : 'Comes back tomorrow.';
      fb.replaceChildren(h('div', { class: `feedback ${ok ? 'ok' : 'bad'}` },
        h('strong', {}, ok ? 'Correct. ' : 'Not quite. '), h('span', { class: 'small' }, when), q.explain && mdBlock(q.explain)));
      next.classList.remove('hidden');
    } }, mdBlock(q.options[j], 'md inline')));
    mount(view,
      h('h1', {}, 'Review'),
      h('div', { class: 'progress' }, h('div', { class: 'progress-fill', style: `width:${(k / items.length) * 100}%` })),
      h('p', { class: 'muted small' }, `${k + 1} of ${items.length} · from Section ${sec.number}: ${sec.title}`),
      mdBlock(q.q),
      q.code && h('div', { class: 'code-block' }, h('pre', { class: 'mono' }, q.code)),
      h('div', { class: 'options' }, buttons),
      fb, sourceLine(q), next);
  }

  function end() {
    mount(view,
      h('h1', {}, 'Review done'),
      h('p', { class: 'stat-num' }, `${right} / ${items.length}`),
      h('p', {}, xp ? `+${xp} XP` : 'Missed ones come back tomorrow.'),
      h('a', { class: 'btn primary', href: '#/learn' }, 'Back to Learn'));
    ctx.refreshBadges?.();
  }

  // Items whose question no longer exists in the content are skipped quietly.
  if (!items.length) empty(); else question();
}
