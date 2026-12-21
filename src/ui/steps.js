// Renders one lesson step. Step types (see PLAN.md, content schemas):
//   text     plain explanation (markdown)
//   code     a command with Copy and Try it
//   predict  "Predict the output": pick an answer, then see the real output
//   idea     "Make it stick": a longer explanation with an analogy or memory trick
//   yourturn a small task the learner types themselves (see yourturn.js)
//   warning  a highlighted caution (e.g. "cannot be practiced in the app")
// Every step shows where its facts come from, and a flag if not yet verified.
import { h, mount } from './dom.js';
import { mdBlock } from './markdown.js';
import { copyText } from '../state/backup.js';
import { shuffledOrder } from './shuffle.js';
import { yourTurnStep } from './yourturn.js';

/**
 * env: { live, tryIt(code), simulate(code, setup) -> Promise<text>, toast }
 * Returns a DOM node.
 */
export function renderStep(step, env) {
  const body = (() => {
    switch (step.type) {
      case 'code': return codeStep(step, env);
      case 'predict': return predictStep(step, env);
      case 'yourturn': return yourTurnStep(step, env);
      case 'warning': return h('div', { class: 'banner warn' }, mdBlock(step.md));
      case 'idea': return h('div', { class: 'idea' }, h('p', { class: 'idea-label' }, 'Make it stick'), mdBlock(step.md));
      default: return mdBlock(step.md);
    }
  })();
  return h('div', { class: 'step' }, body, sourceLine(step));
}

export function codeBlock(code, env, { tryIt = true } = {}) {
  return h('div', { class: 'code-block' },
    h('pre', { class: 'mono' }, code),
    h('div', { class: 'code-actions' },
      h('button', { type: 'button', class: 'btn small ghost', onclick: async () => { env.toast(await copyText(code) ? 'Copied' : 'Copy failed: select the text instead'); } }, 'Copy'),
      tryIt && env.live && h('button', { type: 'button', class: 'btn small primary', onclick: () => env.tryIt(code) }, 'Try it')));
}

function codeStep(step, env) {
  return h('div', {},
    step.md && mdBlock(step.md),
    codeBlock(step.code, env, { tryIt: step.tryIt !== false }),
    step.after && mdBlock(step.after),
    step.note51vs7 && h('div', { class: 'note v51' }, h('strong', {}, 'Windows PowerShell 5.1 vs PowerShell 7: '), mdBlock(step.note51vs7, 'md inline')));
}

function predictStep(step, env) {
  const fb = h('div', { 'aria-live': 'polite' });
  const order = shuffledOrder(step.options.length);
  const buttons = order.map((i) => h('button', {
    type: 'button', class: 'option', onclick: () => choose(i),
  }, step.optionsAreOutput ? h('pre', { class: 'mono' }, step.options[i]) : step.options[i]));

  async function choose(i) {
    const right = i === step.answer;
    buttons.forEach((b, k) => {
      b.disabled = true;
      if (order[k] === step.answer) b.classList.add('right');
      else if (order[k] === i) b.classList.add('wrong');
    });
    mount(fb, h('div', { class: `feedback ${right ? 'ok' : 'bad'}` },
      h('strong', {}, right ? 'Correct.' : 'Not quite.'),
      step.explain && mdBlock(step.explain)));
    if (step.simulated && env.live) {
      const text = await env.simulate(step.code, step.setup);
      fb.append(h('p', { class: 'small muted' }, 'What the simulator shows for this command:'), h('div', { class: 'sim-out' }, text || '(no output)'));
    }
  }

  return h('div', {},
    h('p', { class: 'small muted' }, 'Predict the output'),
    step.md && mdBlock(step.md),
    codeBlock(step.code, env, { tryIt: false }),
    h('div', { class: 'options' }, buttons),
    fb);
}

/** "Where this comes from" line under each step. */
export function sourceLine(item) {
  if (item.verify) {
    return h('p', { class: 'source verify-flag' }, '⚠ Not yet checked against real PowerShell or Microsoft docs. Listed in VERIFY.md.');
  }
  const s = String(item.source || '');
  let text = null;
  if (s.startsWith('golden:')) text = 'Checked by running it in real PowerShell 7.7.1.';
  else if (s.startsWith('docs:')) {
    // "docs:<path>" or "docs:<path> | <page title>", several joined with " + ".
    const names = s.slice(5).split(' + ').map((p) => (p.includes(' | ') ? p.split(' | ')[1] : p.split('/').pop().replace(/\.md$/, '')).trim());
    text = 'Source: Microsoft Learn documentation (' + names.join('; ') + ').';
  }
  else if (s.startsWith('ps-source')) {
    // "ps-source: <file and what it shows>" -> show the detail after the colon.
    const detail = s.includes(':') ? s.slice(s.indexOf(':') + 1).trim() : '';
    text = 'Source: PowerShell source code' + (detail ? ', ' + detail.replace(/^PowerShell\s+/, '') : '') + '.';
  }
  else if (s === 'brief') text = 'Source: verified fact list.';
  else if (s.startsWith('sim')) text = 'Output from the simulator, which matches real PowerShell 7 for this command.';
  return text ? h('p', { class: 'source' }, text) : null;
}
