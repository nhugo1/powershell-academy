// "Order the steps" and "Fix the script" screens, and the script-review boss
// of Part B and C sections (a chain of those exercises).
import { h, mount } from './dom.js';
import { mdBlock } from './markdown.js';
import { sectionOf, loadSection } from '../engine/content.js';
import { firstWrong, isBrokenLine, isRightFix, stagesOf } from '../engine/exercise.js';
import { awardPbq, noteHint, XP } from '../engine/xp.js';
import { shuffledOrder } from './shuffle.js';
import { sourceLine } from './steps.js';
import { celebrate } from './celebrate.js';

export async function renderExercise(view, ctx, [id]) {
  const sec = await sectionOf(id);
  const ex = (sec.exercises || []).find((e) => e.id === id);
  if (!ex) { mount(view, h('p', {}, 'Exercise not found.')); return; }
  run(view, ctx, sec, ex, 'pbqs');
}

/** Boss of a section whose boss is a script review (no terminal). */
export async function renderReviewBoss(view, ctx, [sectionId]) {
  const sec = await loadSection(sectionId);
  run(view, ctx, sec, sec.boss, 'bosses');
}

const LABEL = { order: 'Order the steps', fix: 'Fix the script', review: 'Script review' };

function run(view, ctx, sec, ex, kind) {
  const stages = stagesOf(ex);
  const rec = () => ctx.store.get()[kind][ex.id] || {};
  let hintsShown = rec().hints || 0;
  let retries = 0;
  let k = 0; // current stage

  const stageBox = h('div');
  const hintBox = h('div');
  const done = rec().doneAt;

  function drawHints() {
    const hints = ex.hints || [];
    mount(hintBox, 
      ...hints.slice(0, hintsShown).map((t, n) => h('div', { class: 'note' }, h('strong', {}, `Hint ${n + 1}: `), mdBlock(t, 'md inline'))),
      hintsShown < hints.length
        ? h('button', { type: 'button', class: 'btn small ghost', onclick: () => { hintsShown++; noteHint(ctx.store, kind, ex.id, hintsShown); drawHints(); } },
          `Show hint ${hintsShown + 1} (costs ${XP.hintCost} XP)`)
        : null);
  }

  function nextStage() {
    k++;
    if (k < stages.length) drawStage();
    else finish();
  }

  function drawStage() {
    const st = stages[k];
    const head = stages.length > 1 ? h('p', { class: 'small muted' }, `Part ${k + 1} of ${stages.length} · ${LABEL[st.type]}`) : null;
    mount(stageBox, head, st.prompt && mdBlock(st.prompt),
      st.type === 'order' ? orderStage(st, nextStage) : fixStage(st, nextStage));
  }

  // ---- order: tap the steps in order ----
  // `code: true` steps are lines of a script: shown in monospace with their indentation.
  const stepView = (st, text) => (st.code ? h('code', { class: 'step-code' }, text) : mdBlock(text, 'md inline'));
  function orderStage(st, onDone) {
    const pool = shuffledOrder(st.steps.length);
    // Never start already solved.
    if (pool.every((v, i) => v === i) && pool.length > 1) pool.push(pool.shift());
    const placed = [];
    const box = h('div');
    const fb = h('div', { 'aria-live': 'polite' });
    const draw = () => {
      mount(box, 
        h('p', { class: 'small muted' }, 'Tap the steps in the order you would do them. Tap a placed step to take it back.'),
        h('ol', { class: 'order-placed' }, placed.map((j, n) =>
          h('li', {}, h('button', { type: 'button', class: 'option', onclick: () => { placed.splice(n, 1); mount(fb); draw(); } }, stepView(st, st.steps[j]))))),
        h('div', { class: 'order-pool' }, pool.filter((j) => !placed.includes(j)).map((j) =>
          h('button', { type: 'button', class: 'option', onclick: () => { placed.push(j); mount(fb); draw(); } }, stepView(st, st.steps[j])))),
        placed.length === st.steps.length && h('button', { class: 'btn primary', onclick: check }, 'Check order'));
    };
    const check = () => {
      const w = firstWrong(st, placed);
      if (w === -1) {
        mount(fb, h('div', { class: 'feedback ok' }, h('strong', {}, 'Right order.'), st.explain && mdBlock(st.explain),
          h('button', { class: 'btn primary', onclick: onDone }, k < stages.length - 1 ? 'Next part' : 'Finish')));
        box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        return;
      }
      retries++;
      mount(fb, h('div', { class: 'feedback bad' }, h('strong', {}, 'Not yet. '),
        `Steps 1 to ${w} are right; step ${w + 1} is not. Tap placed steps to take them back.`));
    };
    draw();
    return h('div', {}, box, fb);
  }

  // ---- fix: tap the broken line, then choose the fix ----
  function fixStage(st, onDone) {
    const fb = h('div', { 'aria-live': 'polite' });
    const choices = h('div');
    let found = false;
    const lines = st.lines.map((code, i) => h('button', {
      type: 'button', class: 'script-line',
      onclick: (e) => {
        if (found) return;
        if (isBrokenLine(st, i)) {
          found = true;
          e.currentTarget.classList.add('flagged');
          mount(fb);
          pickFix();
        } else {
          retries++;
          mount(fb, h('div', { class: 'feedback bad' }, h('strong', {}, 'Not that line. '), 'Line ' + (i + 1) + ' is fine. Look again.'));
        }
      },
    }, h('span', { class: 'ln' }, String(i + 1)), h('code', {}, code)));

    function pickFix() {
      const order = shuffledOrder(st.fixes.length);
      const btns = order.map((j) => h('button', { type: 'button', class: 'option', onclick: () => {
        if (isRightFix(st, j)) {
          btns.forEach((b, n) => { b.disabled = true; if (order[n] === j) b.classList.add('right'); });
          mount(fb, h('div', { class: 'feedback ok' }, h('strong', {}, 'Fixed.'), st.explain && mdBlock(st.explain),
            h('button', { class: 'btn primary', onclick: onDone }, k < stages.length - 1 ? 'Next part' : 'Finish')));
        } else {
          retries++;
          btns[order.indexOf(j)].classList.add('wrong');
          btns[order.indexOf(j)].disabled = true;
          mount(fb, h('div', { class: 'feedback bad' }, h('strong', {}, 'Not that one. '), 'Try another fix.'));
        }
      } }, h('code', { class: 'step-code' }, st.fixes[j])));
      mount(choices, h('p', { class: 'small' }, `Right line. What should line ${st.broken + 1} be?`), h('div', { class: 'options' }, btns));
    }

    return h('div', {},
      h('p', { class: 'small muted' }, 'Tap the line that is wrong.'),
      h('div', { class: 'script' }, lines), choices, fb);
  }

  function finish() {
    const got = awardPbq(ctx.store, kind, ex.id, ex.xp, hintsShown, retries);
    mount(view, back(),
      h('h1', {}, kind === 'bosses' ? 'Boss beaten' : 'Solved'),
      h('p', {}, got ? `+${got} XP` : 'No new XP: XP is only given above your best result.'),
      retries > 0 && h('p', { class: 'small muted' }, `${retries} wrong ${retries === 1 ? 'try' : 'tries'} (each costs ${XP.retryCost} XP, never below half).`),
      ex.type === 'review' && ex.explain && h('div', { class: 'card' }, mdBlock(ex.explain)),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => run(view, ctx, sec, ex, kind) }, 'Practice again'),
        h('a', { class: 'btn primary', href: `#/section/${sec.id}` }, 'Back to section')));
    celebrate(kind === 'bosses' ? 'Boss beaten' : 'Solved', got ? `+${got} XP` : '');
  }

  const back = () => h('a', { class: 'back', href: `#/section/${sec.id}` }, `‹ ${sec.title}`);

  drawHints();
  drawStage();
  mount(view, back(),
    h('h1', {}, (kind === 'bosses' ? 'Boss: ' : `${LABEL[ex.type]}: `) + ex.title),
    done && h('p', { class: 'small ok-text' }, '✓ Solved before. You can practice it again.'),
    h('div', { class: 'card ticket' }, h('p', { class: 'small muted' }, `Worth ${ex.xp} XP`), mdBlock(ex.ticket)),
    stageBox, hintBox, sourceLine(ex));
}
