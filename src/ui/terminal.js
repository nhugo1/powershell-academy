// The terminal component: output, input line, chip bar, history, Tab
// completion and Yes/No prompt buttons. Used by the Terminal tab and by the
// "Try it" drawer in lessons.
//
//   const t = createTerminal({ sh, history, onSave, onResult })
//     sh        a shell from engine/sim.js
//     history   array of earlier commands (newest last), or []
//     onSave()  called after every command (persist machine + history)
//     onResult(result, line)  called after every completed command
//     commands  extra chips: cmdlet names used in the current lesson
//   t.el is the element to mount; t.run(line) runs a command as if typed.

import { h, mount } from './dom.js';
import { renderError } from '../ps/errors.js';
import { strings } from '../ps/strings.js';
import { renderPipeline } from './pipeviz.js';

const CHIPS = ['Tab', '↑', '↓', '⏎', '|', '-', '$', '$_', '{', '}', "'", '"', '\\', '*', '(', ')', '.', ',', '='];
const MAX_HISTORY = 200;
const MAX_LINES = 5000; // output lines shown for one command
const MAX_BLOCKS = 400; // output blocks kept on screen

export function createTerminal({ sh, history = [], onSave = () => {}, onResult = () => {}, wrap = true, commands = [] }) {
  let hist = history.slice(-MAX_HISTORY);
  let histPos = hist.length;   // hist.length = the new, unsent line
  let draft = '';
  let pending = null;          // { line, answers } while a prompt waits
  let tabState = null;         // { items, i, start, before, after } while cycling Tab

  const out = h('div', { class: 'term-out' + (wrap ? '' : ' nowrap'), role: 'log', 'aria-live': 'polite' });
  const promptLabel = h('span', { class: 'term-ps' });
  // A textarea so a script can span several lines. Enter runs the command when
  // it is complete; while a { or quote is still open it adds a new line. Shift+Enter
  // always adds a line (and the ⏎ chip does too, for phone keyboards).
  const input = h('textarea', {
    class: 'term-input', rows: '1', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off',
    spellcheck: 'false', enterkeyhint: 'go', 'aria-label': 'PowerShell command',
  });
  const runBtn = h('button', { class: 'btn small primary', type: 'submit' }, 'Run');
  const form = h('form', { class: 'term-input-row', onsubmit: (e) => { e.preventDefault(); submit(); } }, promptLabel, input, runBtn);
  const choiceBox = h('div', { class: 'term-choices hidden' });
  const chips = h('div', { class: 'chips', role: 'toolbar', 'aria-label': 'Keys' },
    [...CHIPS.slice(0, 4), ...commands, ...CHIPS.slice(4)].map((c) => h('button', {
      type: 'button', class: commands.includes(c) ? 'chip cmd' : 'chip', onpointerdown: (e) => e.preventDefault(), // keep the keyboard open
      onclick: () => (commands.includes(c) ? insert(c + ' ') : chip(c)),
    }, c)));
  const wrapBtn = h('button', { type: 'button', class: 'btn small ghost', 'aria-pressed': String(wrap), onclick: toggleWrap }, wrap ? 'Wrap: on' : 'Wrap: off');
  const el = h('div', { class: 'term' }, out, choiceBox, form, chips);

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') { e.preventDefault(); tab(e.shiftKey ? -1 : 1); return; }
    // In a multi-line script the arrow keys move the cursor; history takes over on the first/last line.
    if (e.key === 'ArrowUp' && !input.value.slice(0, input.selectionStart).includes('\n')) { e.preventDefault(); historyMove(-1); return; }
    if (e.key === 'ArrowDown' && !input.value.slice(input.selectionEnd).includes('\n')) { e.preventDefault(); historyMove(1); return; }
    if (e.key === 'Escape') { input.value = ''; tabState = null; grow(); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      if (sh.isIncomplete(input.value)) return; // let the browser add the new line
      e.preventDefault();
      submit();
    }
  });
  input.addEventListener('input', () => { tabState = null; grow(); });

  /** Make the box as tall as its text (up to a limit, then it scrolls). */
  function grow() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight + 2, window.innerHeight * 0.4) + 'px';
  }

  updatePrompt();

  function updatePrompt() { promptLabel.textContent = `PS ${sh.cwd}>`; }

  function print(text, cls = 'out') {
    out.append(h('div', { class: 'term-line ' + cls }, text));
    // Keep the page light on a phone: drop the oldest output blocks.
    while (out.childElementCount > MAX_BLOCKS) out.firstElementChild.remove();
    out.scrollTop = out.scrollHeight;
  }

  function toggleWrap() {
    wrap = !wrap;
    out.classList.toggle('nowrap', !wrap);
    wrapBtn.textContent = wrap ? 'Wrap: on' : 'Wrap: off';
    wrapBtn.setAttribute('aria-pressed', String(wrap));
  }

  function chip(c) {
    if (c === 'Tab') return tab(1);
    if (c === '↑') return historyMove(-1);
    if (c === '↓') return historyMove(1);
    if (c === '⏎') return insert('\n');
    insert(c);
  }

  function insert(text) {
    const s = input.selectionStart ?? input.value.length;
    const e = input.selectionEnd ?? s;
    input.value = input.value.slice(0, s) + text + input.value.slice(e);
    input.setSelectionRange(s + text.length, s + text.length);
    tabState = null;
    grow();
    input.focus();
  }

  function historyMove(dir) {
    if (!hist.length) return;
    if (histPos === hist.length) draft = input.value;
    histPos = Math.max(0, Math.min(hist.length, histPos + dir));
    input.value = histPos === hist.length ? draft : hist[histPos];
    input.setSelectionRange(input.value.length, input.value.length);
    grow();
  }

  function tab(dir) {
    if (!tabState) {
      const cursor = input.selectionStart ?? input.value.length;
      const r = sh.complete(input.value, cursor);
      if (!r.items.length) return;
      tabState = { items: r.items, i: dir > 0 ? 0 : r.items.length - 1, before: input.value.slice(0, r.start), after: input.value.slice(r.end) };
    } else {
      tabState.i = (tabState.i + dir + tabState.items.length) % tabState.items.length;
    }
    const t = tabState;
    input.value = t.before + t.items[t.i] + t.after;
    const pos = (t.before + t.items[t.i]).length;
    input.setSelectionRange(pos, pos);
    input.focus();
  }

  function submit() {
    if (pending) return; // answer the prompt first
    const line = input.value;
    input.value = '';
    draft = '';
    tabState = null;
    grow();
    run(line);
  }

  /** Run a command as if typed (used by "Try it" buttons too). */
  function run(line) {
    // Later lines of a script are shown with PowerShell's ">> " continuation prompt.
    print(`PS ${sh.cwd}> ${line.split('\n').join('\n>> ')}`, 'echo');
    if (line.trim()) {
      if (hist[hist.length - 1] !== line) hist.push(line);
      hist = hist.slice(-MAX_HISTORY);
    }
    histPos = hist.length;
    if (!line.trim()) { onSave(hist); return; }
    execute(line, []);
  }

  function execute(line, answers) {
    const r = sh.run(line, { answers });
    if (r.prompt) {
      pending = { line, answers };
      showPrompt(r.prompt);
      return;
    }
    pending = null;
    choiceBox.classList.add('hidden');
    show(r);
    updatePrompt();
    onSave(hist);
    onResult(r, line);
  }

  /** PowerShell asks for a value (a mandatory parameter): show the question and a text box. */
  function showTextPrompt(p) {
    print('', 'out');
    for (const l of p.lines) print(l, 'out');
    const box = h('input', { class: 'term-input', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': p.label.trim() });
    const send = () => {
      const a = box.value;
      print(p.label + a, 'out');
      execute(pending.line, [...pending.answers, a]);
    };
    mount(choiceBox,
      h('div', { class: 'small muted' }, 'PowerShell is asking for a value:'),
      h('form', { class: 'term-input-row', onsubmit: (e) => { e.preventDefault(); send(); } },
        h('span', { class: 'term-ps' }, p.label), box, h('button', { class: 'btn small primary', type: 'submit' }, 'Send')));
    choiceBox.classList.remove('hidden');
    box.focus();
  }

  function showPrompt(p) {
    if (p.kind === 'text') return showTextPrompt(p);
    // The question text, as PowerShell prints it, then answer buttons.
    print('', 'out');
    print(p.caption, 'out');
    print(p.message, 'out');
    print(p.choices, 'out');
    const answer = (a) => {
      print(`You answered: ${a}`, 'muted');
      execute(pending.line, [...pending.answers, a]);
    };
    mount(choiceBox, 
      h('div', { class: 'small muted' }, 'PowerShell is asking. Choose an answer:'),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn small', onclick: () => answer('Y') }, '[Y] Yes'),
        h('button', { type: 'button', class: 'btn small', onclick: () => answer('A') }, '[A] Yes to All'),
        h('button', { type: 'button', class: 'btn small', onclick: () => answer('N') }, '[N] No'),
        h('button', { type: 'button', class: 'btn small', onclick: () => answer('L') }, '[L] No to All')),
      h('div', { class: 'small muted' }, '[S] Suspend and [?] Help are not simulated.'));
    choiceBox.classList.remove('hidden');
    choiceBox.scrollIntoView({ block: 'nearest' });
  }

  function show(r) {
    // Prompts answered during this run were already shown; skip them here.
    let first = true;
    for (const e of r.events) {
      if (e.type === 'clear') { mount(out); continue; }
      if (e.type === 'prompt') continue;
      if (e.type === 'output') {
        // Trim the blank lines PowerShell puts around tables at the very start.
        const lines = first ? dropLeadingBlank(e.lines) : e.lines;
        if (lines.length > MAX_LINES) {
          print(lines.slice(0, MAX_LINES).join('\n'), 'out');
          print(`[Simulator] Showing the first ${MAX_LINES.toLocaleString('en-US')} of ${lines.length.toLocaleString('en-US')} lines. Real PowerShell prints them all.`, 'sim');
        } else if (lines.length) print(lines.join('\n'), 'out');
      } else if (e.type === 'host') print(e.text, 'out');
      else if (e.type === 'error') print(renderError(e.err), e.err.sim ? 'sim' : 'err');
      else if (e.type === 'note') print(e.text, 'sim');
      first = false;
    }
    if (r.stages && r.stages.length > 1) {
      const box = h('div', { class: 'term-line' });
      const btn = h('button', { type: 'button', class: 'btn small ghost', onclick: () => { btn.remove(); box.append(renderPipeline(r.stages, sh.shell.formatter)); } }, 'Show the pipeline');
      box.append(btn);
      out.append(box);
      out.scrollTop = out.scrollHeight;
    }
  }

  function clear() { mount(out); }

  return {
    el, wrapBtn, run, clear, print,
    focus: () => input.focus(),
    setInput: (text) => { input.value = text; grow(); input.focus(); },
    refreshPrompt: updatePrompt,
    get history() { return hist; },
    banner: strings.banner,
  };
}

function dropLeadingBlank(lines) {
  let i = 0;
  while (i < lines.length && lines[i] === '') i++;
  return lines.slice(i);
}
