// Lesson screen: one step at a time, Back/Next, exact resume.
import { h, mount } from './dom.js';
import { findLesson, sectionCommands } from '../engine/content.js';
import { newSimShell } from '../engine/sim.js';
import { applySetup } from '../engine/grader.js';
import { awardLesson } from '../engine/xp.js';
import { celebrate } from './celebrate.js';
import { renderStep } from './steps.js';
import { turnUnlocked } from './yourturn.js';
import { createDrawer } from './drawer.js';
import { lessonLocked, midtermOf } from '../engine/exams.js';

let drawer = null; // one per lesson visit

export async function renderLesson(view, ctx, [lessonId]) {
  const found = await findLesson(lessonId);
  if (!found) { mount(view, h('p', {}, 'Lesson not found.'), h('a', { href: '#/learn' }, 'Back to Learn')); return; }
  const { section, lesson, index } = found;

  // The second half of a section stays shut until its midterm is passed.
  if (lessonLocked(ctx.store.get(), section, index)) {
    const m = midtermOf(section);
    mount(view, h('a', { class: 'back', href: `#/section/${section.id}` }, `‹ ${section.title}`),
      h('h1', {}, '🔒 Locked'),
      h('p', {}, 'Pass the midterm to unlock the second half of this section.'),
      h('a', { class: 'btn primary', href: `#/exam/${m.id}` }, 'Go to the midterm'));
    return;
  }

  if (!ctx.store.get().lessons[lesson.id]) {
    ctx.store.update((s) => { s.lessons[lesson.id] = { step: 0, done: false, doneAt: null }; });
  }

  drawer?.destroy();
  drawer = null;
  const leave = () => { drawer?.destroy(); drawer = null; window.removeEventListener('hashchange', leave); };
  window.addEventListener('hashchange', leave);

  const env = {
    live: !!section.live,
    toast: ctx.toast,
    store: ctx.store,
    setup: lesson.setup,
    unlock() {},          // set for each step below: turns the Next button on
    async tryIt(code) {
      if (!drawer) {
        const sh = await newSimShell();
        applySetup(sh, lesson.setup);
        drawer = createDrawer(sh, sectionCommands(section));
      }
      drawer.open(code);
    },
    async simulate(code, setup) {
      const sh = await newSimShell();
      applySetup(sh, setup || lesson.setup);
      return sh.run(code).text;
    },
  };

  const draw = () => {
    const rec = ctx.store.get().lessons[lesson.id];
    const i = Math.min(rec.step, lesson.steps.length - 1);
    const step = lesson.steps[i];
    const last = i === lesson.steps.length - 1;

    const go = (delta) => {
      ctx.store.update((s) => { s.lessons[lesson.id].step = Math.max(0, i + delta); });
      drawer?.close();
      draw();
      window.scrollTo(0, 0);
    };
    const finish = () => {
      const got = awardLesson(ctx.store, lesson.id);
      ctx.store.update((s) => { s.lessons[lesson.id].step = 0; });
      celebrate('Lesson complete', got ? `+${got} XP` : '');
      ctx.navigate(`#/section/${section.id}`);
    };

    // A "Your turn" step keeps Next off until it is passed (or "Show me" was used).
    const locked = step.type === 'yourturn' && !turnUnlocked(ctx.store, step);
    const nextBtn = last
      ? h('button', { class: 'btn primary', onclick: finish, disabled: locked }, 'Finish lesson')
      : h('button', { class: 'btn primary', onclick: () => go(1), disabled: locked }, 'Next');
    env.unlock = () => { nextBtn.disabled = false; lockNote.hidden = true; };
    const lockNote = h('p', { class: 'small muted center', hidden: !locked }, 'Solve it (or use Show me) to continue.');

    mount(view,
      h('a', { class: 'back', href: `#/section/${section.id}` }, `‹ ${section.title}`),
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': lesson.steps.length, 'aria-valuenow': i + 1 },
        h('div', { class: 'progress-fill', style: `width:${((i + 1) / lesson.steps.length) * 100}%` })),
      h('p', { class: 'muted small' }, `${lesson.title} · step ${i + 1} of ${lesson.steps.length}`),
      step.title && h('h1', {}, step.title),
      renderStep(step, env),
      h('div', { class: 'step-nav' },
        h('button', { class: 'btn ghost', disabled: i === 0, onclick: () => go(-1) }, 'Back'),
        nextBtn),
      lockNote,
      env.live && h('p', { class: 'center' }, h('button', { type: 'button', class: 'btn small ghost', onclick: () => env.tryIt() }, 'Open practice terminal')));
  };
  draw();
}
