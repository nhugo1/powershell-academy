// "Your turn" lesson step: a small task the learner solves by TYPING their own
// command in a terminal. No pre-filled code and no Try-it button.
//
// Graded on the RESULT (the same check kinds the help desk tickets use, see
// engine/grader.js), so any correct way of writing it passes. A failing check
// can carry a "fail" message that says specifically what is off.
//
// Step shape (content/section-NN.json):
//   { type: 'yourturn', id: 's02-y1', title, task (markdown), setup?: {...},
//     checks: [...], hints: [nudge, almost-the-answer], solution: ['cmd', ...],
//     explain (markdown), xp?: 5, source | verify }
// Progress is saved in state.turns[id]: { best, attempts, doneAt, hints, shown }.
// The lesson's Next button stays off until the step is passed or "Show me" was used.
import { h, mount } from './dom.js';
import { mdBlock } from './markdown.js';
import { newSimShell } from '../engine/sim.js';
import { applySetup, createLog, recordRun, grade, passed } from '../engine/grader.js';
import { awardPbq, noteHint, noteShown, XP } from '../engine/xp.js';
import { createTerminal } from './terminal.js';
import { strings } from '../ps/strings.js';

export const YOURTURN_XP = 10;   // first try, no hints; Show me pays 1

/** The learner's saved record for this step. */
const recOf = (env, step) => env.store.get().turns?.[step.id] || {};

/** Is Next allowed? True once the step is passed or the answer was shown. */
export function turnUnlocked(store, step) {
  const r = store.get().turns?.[step.id];
  return !!(r && (r.doneAt || r.shown));
}

/** Returns the DOM node for the step body. env: { store, setup, toast, unlock() } */
export function yourTurnStep(step, env) {
  const termBox = h('div');
  const results = h('div', { 'aria-live': 'polite' });
  const hintBox = h('div');
  const showBox = h('div');
  const actions = h('div', { class: 'btn-row' });
  let sh;
  let log;
  let runs = 0;
  let lastFailed = false;
  let hintsShown = recOf(env, step).hints || 0;
  let shown = !!recOf(env, step).shown;
  const hints = step.hints || [];
  const setup = step.setup || env.setup;

  async function fresh() {
    sh = await newSimShell();
    applySetup(sh, setup);
    log = createLog();
    runs = 0;
    lastFailed = false;
    const term = createTerminal({
      sh,
      onResult: (r, line) => { runs++; lastFailed = !!(r.hadError || r.parseError); recordRun(log, r, line); },
    });
    mount(termBox, term.el);
    mount(results);
  }

  async function check() {
    if (runs === 0) {
      mount(results, h('div', { class: 'feedback bad' }, h('strong', {}, 'Nothing to check yet.'),
        h('p', {}, 'Type your command in the terminal above and press Run. Then press Check.')));
      return;
    }
    const ref = await newSimShell();
    applySetup(ref, setup);
    const res = grade({ checks: step.checks }, sh, log, (cmd) => ref.run(cmd).text);
    if (!passed(res)) {
      const bad = res.filter((r) => !r.ok && !r.optional);
      const msgs = bad.map((r) => r.fail || r.label);
      mount(results, h('div', { class: 'feedback bad' },
        h('strong', {}, 'Not quite.'),
        lastFailed && !step.checks.every((c) => c.kind === 'typed') && h('p', {}, 'Your last command gave an error. Read the message, fix the command and run it again.'),
        h('ul', { class: 'check-list' },
          res.map((r) => h('li', { class: r.ok ? 'ok' : 'bad' }, `${r.ok ? '✓' : '✗'} ${r.label}`)),
        ),
        h('ul', {}, msgs.map((m) => h('li', {}, mdBlock(m, 'md inline'))))));
      env.store.update((s) => { const r = (s.turns ||= {})[step.id] ||= { best: 0, attempts: 0, doneAt: null }; r.attempts++; });
      return;
    }
    const got = awardPbq(env.store, 'turns', step.id, shown ? 1 : (step.xp || YOURTURN_XP), hintsShown);
    env.unlock();
    mount(results, h('div', { class: 'feedback ok' },
      h('strong', {}, got ? `Correct · +${got} XP` : 'Correct'),
      step.explain && mdBlock(step.explain)));
    if (got) env.toast(`+${got} XP`);
  }

  function drawHints() {
    mount(hintBox,
      ...hints.slice(0, hintsShown).map((t, n) => h('div', { class: 'note' }, h('strong', {}, `Hint ${n + 1}: `), mdBlock(t, 'md inline'))),
      hintsShown < hints.length
        ? h('button', { type: 'button', class: 'btn small ghost', onclick: () => { hintsShown++; noteHint(env.store, 'turns', step.id, hintsShown); drawHints(); drawShow(); } },
          `Show hint ${hintsShown + 1} (a little less XP)`)
        : null);
  }

  function drawShow() {
    if (shown) {
      mount(showBox,
        h('p', { class: 'small muted' }, 'One good answer:'),
        h('div', { class: 'sim-out' }, step.solution.join('\n')),
        step.explain && mdBlock(step.explain),
        h('p', { class: 'small muted' }, 'You can still type it yourself and press Check to earn the XP.'));
      return;
    }
    // "Show me" appears only after both hints, so it is a last resort.
    mount(showBox, hintsShown >= hints.length
      ? h('button', { type: 'button', class: 'btn small', onclick: () => { shown = true; noteShown(env.store, 'turns', step.id); env.unlock(); drawShow(); } }, 'Show me')
      : null);
  }

  mount(actions,
    h('button', { class: 'btn primary', type: 'button', onclick: check }, 'Check my work'),
    h('button', { class: 'btn ghost', type: 'button', onclick: () => { if (confirm('Start over with a fresh machine?')) fresh(); } }, 'Start over'));

  fresh();
  drawHints();
  drawShow();
  const done = recOf(env, step).doneAt;
  return h('div', { class: 'yourturn' },
    h('p', { class: 'idea-label' }, 'Your turn'),
    mdBlock(step.task),
    done && h('p', { class: 'small ok-text' }, '✓ Done before. You can practice it again.'),
    h('div', { class: 'terminal-banner' }, strings.banner),
    termBox,
    actions,
    results,
    hintBox,
    showBox);
}

export { XP };
