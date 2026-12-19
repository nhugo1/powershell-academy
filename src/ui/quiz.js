// Section quiz: one question at a time, feedback right away, score at the end.
// Missed questions are queued for Review (due in 1 day).
import { h, mount } from './dom.js';
import { mdBlock } from './markdown.js';
import { loadSection } from '../engine/content.js';
import { awardQuiz } from '../engine/xp.js';
import { scheduleMiss } from '../engine/gamify.js';
import { sourceLine } from './steps.js';
import { shuffledOrder } from './shuffle.js';
import { celebrate } from './celebrate.js';

export async function renderQuiz(view, ctx, [sectionId]) {
  const sec = await loadSection(sectionId);
  const qs = sec.quiz || [];
  const quizId = `${sec.id}-quiz`;
  let i = 0;
  let score = 0;
  const missed = [];

  const header = () => h('div', {},
    h('a', { class: 'back', href: `#/section/${sec.id}` }, `‹ ${sec.title}`),
    h('h1', {}, 'Quiz'),
    h('div', { class: 'progress' }, h('div', { class: 'progress-fill', style: `width:${(i / qs.length) * 100}%` })));

  function question() {
    const q = qs[i];
    const fb = h('div', { 'aria-live': 'polite' });
    const next = h('button', { class: 'btn primary hidden', onclick: () => { i++; i < qs.length ? question() : end(); } }, i === qs.length - 1 ? 'See results' : 'Next question');
    // order[k] = which original option is shown in place k
    const order = shuffledOrder(q.options.length);
    const buttons = order.map((j) => h('button', { type: 'button', class: 'option', onclick: () => choose(j) }, mdBlock(q.options[j], 'md inline')));
    function choose(j) {
      const right = j === q.answer;
      if (right) score++;
      else missed.push(q);
      buttons.forEach((b, k) => { b.disabled = true; if (order[k] === q.answer) b.classList.add('right'); else if (order[k] === j) b.classList.add('wrong'); });
      fb.replaceChildren(h('div', { class: `feedback ${right ? 'ok' : 'bad'}` }, h('strong', {}, right ? 'Correct.' : 'Not quite.'), q.explain && mdBlock(q.explain)));
      next.classList.remove('hidden');
      if (!right) ctx.store.update((s) => { scheduleMiss(s, q.id, Date.now()); });
    }
    mount(view, header(),
      h('p', { class: 'muted small' }, `Question ${i + 1} of ${qs.length}`),
      mdBlock(q.q),
      q.code && h('div', { class: 'code-block' }, h('pre', { class: 'mono' }, q.code)),
      h('div', { class: 'options' }, buttons),
      fb, sourceLine(q), next);
  }

  function end() {
    const got = awardQuiz(ctx.store, quizId, score, qs.length);
    if (score === qs.length) celebrate('Perfect quiz', got ? `+${got} XP` : '');
    mount(view,
      h('a', { class: 'back', href: `#/section/${sec.id}` }, `‹ ${sec.title}`),
      h('h1', {}, 'Quiz results'),
      h('p', { class: 'stat-num' }, `${score} / ${qs.length}`),
      got ? h('p', {}, `+${got} XP`) : h('p', { class: 'muted' }, 'No new XP: XP is only given above your best score.'),
      missed.length ? h('div', { class: 'card' },
        h('h2', {}, 'To review'),
        h('p', { class: 'small muted' }, 'These come back in the Review tab tomorrow, then after 3 and 7 days if you get them right.'),
        h('ul', {}, missed.map((q) => h('li', {}, mdBlock(q.q, 'md inline'))))) : h('p', {}, 'Perfect score.'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => { i = 0; score = 0; missed.length = 0; question(); } }, 'Try again'),
        h('a', { class: 'btn primary', href: `#/section/${sec.id}` }, 'Back to section')));
  }

  if (!qs.length) { mount(view, header(), h('p', {}, 'No quiz in this section yet.')); return; }
  question();
}
