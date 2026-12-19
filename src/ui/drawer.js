// The "Try it" drawer: a terminal sliding up from the bottom of a lesson.
// One drawer (and one practice machine) per lesson visit, so commands in
// later steps can build on earlier ones. It is not saved.
import { h } from './dom.js';
import { createTerminal } from './terminal.js';
import { strings } from '../ps/strings.js';

export function createDrawer(sh, commands = []) {
  const term = createTerminal({ sh, commands });
  const close = () => { el.classList.remove('open'); document.body.classList.remove('drawer-open'); };
  const el = h('div', { class: 'drawer', role: 'dialog', 'aria-label': 'Practice terminal', 'aria-modal': 'false' },
    h('div', { class: 'drawer-head' },
      h('span', { class: 'small warn-text' }, strings.banner),
      h('button', { type: 'button', class: 'btn small ghost', onclick: close }, 'Close')),
    term.el);
  document.body.append(el);
  return {
    /** Open the drawer and run `code` in it (or just open, if no code). */
    open(code) {
      el.classList.add('open');
      document.body.classList.add('drawer-open');
      if (code) term.run(code);
    },
    close,
    destroy() { close(); el.remove(); },
    term,
  };
}
