// Lesson screen. M1 version: text steps with Back/Next and exact resume.
// (Code samples, Try it, Predict the output arrive in M3.)
import { h, mount } from './dom.js';
import { mdBlock } from './markdown.js';
import { findLesson } from '../engine/content.js';

export async function renderLesson(view, ctx, [lessonId]) {
  const found = await findLesson(lessonId);
  if (!found) { mount(view, h('p', {}, 'Lesson not found.'), h('a', { href: '#/learn' }, 'Back to Learn')); return; }
  const { section, lesson } = found;

  // Make sure there is a progress record, so "resume" knows about this lesson.
  if (!ctx.store.get().lessons[lesson.id]) {
    ctx.store.update((s) => { s.lessons[lesson.id] = { step: 0, done: false, doneAt: null }; });
  }

  const draw = () => {
    const rec = ctx.store.get().lessons[lesson.id];
    const i = Math.min(rec.step, lesson.steps.length - 1);
    const step = lesson.steps[i];
    const last = i === lesson.steps.length - 1;

    const go = (delta) => {
      ctx.store.update((s) => { s.lessons[lesson.id].step = Math.max(0, i + delta); });
      draw();
      view.scrollTo?.(0, 0);
      window.scrollTo(0, 0);
    };
    const finish = () => {
      ctx.store.update((s) => {
        const r = s.lessons[lesson.id];
        if (!r.done) { r.done = true; r.doneAt = Date.now(); }
        r.step = 0;
      });
      ctx.toast('Lesson complete');
      ctx.navigate(`#/section/${section.id}`);
    };

    mount(view,
      h('a', { class: 'back', href: `#/section/${section.id}` }, `‹ ${section.title}`),
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': lesson.steps.length, 'aria-valuenow': i + 1 },
        h('div', { class: 'progress-fill', style: `width:${((i + 1) / lesson.steps.length) * 100}%` })),
      h('p', { class: 'muted small' }, `${lesson.title} · step ${i + 1} of ${lesson.steps.length}`),
      step.title && h('h1', {}, step.title),
      mdBlock(step.md),
      h('div', { class: 'step-nav' },
        h('button', { class: 'btn ghost', disabled: i === 0, onclick: () => go(-1) }, 'Back'),
        last
          ? h('button', { class: 'btn primary', onclick: finish }, 'Finish lesson')
          : h('button', { class: 'btn primary', onclick: () => go(1) }, 'Next')));
  };
  draw();
}
