// Short status messages at the bottom of the screen.
import { h, mount } from './dom.js';

let timer = null;

/**
 * toast('Saved')                      -> disappears after 3 s
 * toast('Update ready', { action: { label: 'Reload', run: fn }, sticky: true })
 */
export function toast(message, { action = null, sticky = false } = {}) {
  const el = document.getElementById('toast');
  if (!el) return;
  clearTimeout(timer);
  mount(el,
    h('span', {}, message),
    action && h('button', { class: 'btn small', onclick: () => { hide(); action.run(); } }, action.label),
    sticky && h('button', { class: 'btn small ghost', 'aria-label': 'Dismiss', onclick: hide }, '✕'),
  );
  el.classList.add('show');
  if (!sticky) timer = setTimeout(hide, 3000);
}

function hide() {
  document.getElementById('toast')?.classList.remove('show');
}
