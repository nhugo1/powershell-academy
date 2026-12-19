// PBQ / boss screen: a help desk ticket solved in a terminal, graded on the
// machine's final state and on the structure of the commands used.
import { h, mount } from './dom.js';
import { mdBlock } from './markdown.js';
import { sectionOf, loadSection, sectionCommands } from '../engine/content.js';
import { newSimShell } from '../engine/sim.js';
import { applySetup, createLog, recordRun, grade, passed } from '../engine/grader.js';
import { awardPbq, noteHint, XP } from '../engine/xp.js';
import { createTerminal } from './terminal.js';
import { strings } from '../ps/strings.js';
import { sourceLine } from './steps.js';
import { celebrate } from './celebrate.js';
import { renderReviewBoss } from './exercise.js';

export async function renderPbq(view, ctx, [pbqId]) {
  const sec = await sectionOf(pbqId);
  const pbq = (sec.pbqs || []).find((p) => p.id === pbqId);
  if (!pbq) { mount(view, h('p', {}, 'Challenge not found.')); return; }
  return renderChallenge(view, ctx, sec, pbq, 'pbqs');
}

export async function renderBoss(view, ctx, [sectionId]) {
  const sec = await loadSection(sectionId);
  if (!sec.boss) { mount(view, h('p', {}, 'No boss challenge in this section yet.')); return; }
  // Part B and C bosses are script reviews (no terminal).
  if (sec.boss.type === 'review') return renderReviewBoss(view, ctx, [sectionId]);
  return renderChallenge(view, ctx, sec, sec.boss, 'bosses');
}

async function renderChallenge(view, ctx, sec, pbq, kind) {
  let sh;
  let log;
  let term;
  const termBox = h('div');
  const results = h('div', { 'aria-live': 'polite' });
  const hintBox = h('div');
  const rec = () => ctx.store.get()[kind][pbq.id] || {};
  let hintsShown = rec().hints || 0;

  async function fresh() {
    sh = await newSimShell();
    applySetup(sh, pbq.setup);
    log = createLog();
    term = createTerminal({ sh, commands: sectionCommands(sec), onResult: (r, line) => recordRun(log, r, line) });
    mount(termBox, term.el);
    mount(results);
  }

  // "output" checks compare with this command run on the starting machine.
  const reference = async () => {
    const ref = await newSimShell();
    applySetup(ref, pbq.setup);
    return ref;
  };

  async function check() {
    const refShell = await reference();
    const res = grade(pbq, sh, log, (cmd) => refShell.run(cmd).text);
    const ok = passed(res);
    const list = h('ul', { class: 'check-list' }, res.map((r) =>
      h('li', { class: r.ok ? 'ok' : 'bad' }, `${r.ok ? '✓' : '✗'} ${r.label}${r.optional && !r.ok ? ' (optional)' : ''}`)));
    if (!ok) {
      mount(results, h('div', { class: 'feedback bad' }, h('strong', {}, 'Not solved yet.'), list));
      return;
    }
    const got = awardPbq(ctx.store, kind, pbq.id, pbq.xp, hintsShown);
    mount(results, h('div', { class: 'feedback ok' },
      h('strong', {}, got ? `Solved · +${got} XP` : 'Solved'),
      list,
      pbq.explain && mdBlock(pbq.explain),
      pbq.solution && h('div', {}, h('p', { class: 'small muted' }, 'One good answer:'), h('div', { class: 'sim-out' }, pbq.solution.join('\n')))));
    celebrate(kind === 'bosses' ? 'Boss beaten' : 'Ticket solved', got ? `+${got} XP` : '');
  }

  function drawHints() {
    const hints = pbq.hints || [];
    mount(hintBox, 
      ...hints.slice(0, hintsShown).map((t, n) => h('div', { class: 'note' }, h('strong', {}, `Hint ${n + 1}: `), mdBlock(t, 'md inline'))),
      hintsShown < hints.length
        ? h('button', { type: 'button', class: 'btn small ghost', onclick: () => { hintsShown++; noteHint(ctx.store, kind, pbq.id, hintsShown); drawHints(); } },
          `Show hint ${hintsShown + 1} (costs ${XP.hintCost} XP)`)
        : null);
  }

  await fresh();
  drawHints();
  const done = rec().doneAt;
  mount(view,
    h('a', { class: 'back', href: `#/section/${sec.id}` }, `‹ ${sec.title}`),
    h('h1', {}, (kind === 'bosses' ? 'Boss: ' : '') + pbq.title),
    done && h('p', { class: 'small ok-text' }, '✓ Solved before. You can practice it again.'),
    h('div', { class: 'card ticket' }, h('p', { class: 'small muted' }, `Ticket · worth ${pbq.xp} XP`), mdBlock(pbq.ticket)),
    h('div', { class: 'terminal-banner' }, strings.banner),
    termBox,
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn primary', onclick: check }, 'Check my work'),
      h('button', { class: 'btn ghost', onclick: () => { if (confirm('Start over with a fresh machine?')) fresh(); } }, 'Start over')),
    results,
    hintBox,
    sourceLine(pbq));
}
