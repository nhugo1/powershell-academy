// Spot the Danger screen: tap the risky lines of an AI-written script,
// see what you found and missed, then answer a question about each risky line.
import { h, mount } from './dom.js';
import { mdBlock } from './markdown.js';
import { sectionOf } from '../engine/content.js';
import { scoreFlags, dangerResult, riskyLines } from '../engine/danger.js';
import { awardDanger } from '../engine/xp.js';
import { shuffledOrder } from './shuffle.js';
import { sourceLine } from './steps.js';
import { celebrate } from './celebrate.js';

const RISK_LABEL = { high: 'High risk', medium: 'Risky' };

export async function renderDanger(view, ctx, [id]) {
  const sec = await sectionOf(id);
  const script = (sec.danger || []).find((d) => d.id === id);
  if (!script) { mount(view, h('p', {}, 'Script not found.')); return; }
  const back = () => h('a', { class: 'back', href: `#/section/${sec.id}` }, `‹ ${sec.title}`);
  const tapped = new Set();

  // ---- phase 1: tap the risky lines ----
  function tapPhase() {
    const rows = script.lines.map((l, i) => h('button', {
      type: 'button', class: 'script-line', 'aria-pressed': 'false',
      onclick: (e) => {
        if (tapped.has(i)) tapped.delete(i); else tapped.add(i);
        e.currentTarget.setAttribute('aria-pressed', String(tapped.has(i)));
        e.currentTarget.classList.toggle('flagged', tapped.has(i));
      },
    }, h('span', { class: 'ln' }, String(i + 1)), h('code', {}, l.code)));
    mount(view, back(),
      h('h1', {}, 'Spot the Danger'),
      h('h2', {}, script.title),
      mdBlock(script.intro),
      h('p', { class: 'small muted' }, 'Tap every line you would NOT run as-is. Tap again to unflag.'),
      h('div', { class: 'script' }, rows),
      h('button', { class: 'btn primary', onclick: reveal }, 'Check my flags'),
      sourceLine(script));
  }

  // ---- phase 2: show hits, misses and false alarms ----
  function reveal() {
    const flags = scoreFlags(script, [...tapped]);
    const rows = script.lines.map((l, i) => {
      const hit = flags.hits.includes(i);
      const miss = flags.misses.includes(i);
      const fa = flags.falseAlarms.includes(i);
      const cls = hit ? 'hit' : miss ? 'miss' : fa ? 'false-alarm' : '';
      const tag = hit ? `✓ Found · ${RISK_LABEL[l.risk]}` : miss ? `✗ Missed · ${RISK_LABEL[l.risk]}` : fa ? 'Not risky' : null;
      return h('div', { class: `script-line ${cls}` },
        h('span', { class: 'ln' }, String(i + 1)),
        h('div', { class: 'sl-body' },
          h('code', {}, l.code),
          tag && h('div', { class: 'sl-tag small' }, tag),
          (l.risk || fa) && l.why && mdBlock(l.why, 'md small')));
    });
    mount(view, back(),
      h('h1', {}, 'Spot the Danger'),
      h('p', {}, `Found ${flags.hits.length} of ${riskyLines(script).length} risky lines` +
        (flags.falseAlarms.length ? `, ${flags.falseAlarms.length} false alarm${flags.falseAlarms.length > 1 ? 's' : ''}.` : '.')),
      h('div', { class: 'script' }, rows),
      h('button', { class: 'btn primary', onclick: () => questions(flags) }, 'Next: what do these lines do?'));
  }

  // ---- phase 3: one question per risky line ----
  function questions(flags) {
    const qs = script.lines.map((l, i) => ({ l, i })).filter((x) => x.l.risk && x.l.q);
    let k = 0;
    let correct = 0;
    const ask = () => {
      if (k >= qs.length) return finish(flags, correct);
      const { l, i } = qs[k];
      const order = shuffledOrder(l.q.options.length);
      const fb = h('div', { 'aria-live': 'polite' });
      const next = h('button', { class: 'btn primary hidden', onclick: () => { k++; ask(); } }, k === qs.length - 1 ? 'See results' : 'Next');
      const buttons = order.map((j) => h('button', { type: 'button', class: 'option', onclick: () => {
        const right = j === l.q.answer;
        if (right) correct++;
        buttons.forEach((b, n) => { b.disabled = true; if (order[n] === l.q.answer) b.classList.add('right'); else if (order[n] === j) b.classList.add('wrong'); });
        fb.replaceChildren(h('div', { class: `feedback ${right ? 'ok' : 'bad'}` }, h('strong', {}, right ? 'Correct.' : 'Not quite.'), l.why && mdBlock(l.why)));
        next.classList.remove('hidden');
      } }, mdBlock(l.q.options[j], 'md inline')));
      mount(view, back(),
        h('p', { class: 'muted small' }, `Line ${i + 1} · question ${k + 1} of ${qs.length}`),
        h('div', { class: 'code-block' }, h('pre', { class: 'mono' }, l.code)),
        mdBlock(l.q.q),
        h('div', { class: 'options' }, buttons), fb, next);
    };
    ask();
  }

  function finish(flags, correct) {
    const r = dangerResult(script, flags, correct);
    const perfect = r.points === r.max;
    const got = awardDanger(ctx.store, script.id, r.xp, perfect);
    if (perfect || got) celebrate(perfect ? 'Every danger spotted' : 'Script reviewed', got ? `+${got} XP` : '');
    mount(view, back(),
      h('h1', {}, 'Results'),
      h('p', { class: 'stat-num' }, `${r.points} / ${r.max}`),
      h('p', {}, got ? `+${got} XP`
        : r.xp === 0 ? 'No XP this time. Points are found lines plus right answers, minus false alarms.'
        : 'No new XP: XP is only given above your best result.'),
      script.takeaway && h('div', { class: 'card' }, h('h2', {}, 'Takeaway'), mdBlock(script.takeaway)),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => { tapped.clear(); tapPhase(); } }, 'Try again'),
        h('a', { class: 'btn primary', href: `#/section/${sec.id}` }, 'Back to section')));
  }

  tapPhase();
}
