// First-run screen, shown only in a browser tab (not in the installed app).
import { h, mount } from './dom.js';
import { platformHint } from '../state/persist.js';

export function renderFirstRun(view, ctx, onContinue) {
  const p = platformHint();
  const steps = {
    ios: [
      'Tap the Share button (square with an arrow) in Safari.',
      'Scroll down and tap "Add to Home Screen", then "Add".',
      'Close Safari and open PowerShell Academy from your Home Screen.',
    ],
    android: [
      'Tap the browser menu (three dots).',
      'Tap "Install app" or "Add to Home screen".',
      'Open PowerShell Academy from your Home Screen.',
    ],
    other: [
      'Use your browser\'s "Install" button or menu item (in the address bar or menu).',
      'Open PowerShell Academy from where it was installed.',
    ],
  }[p];

  mount(view,
    h('div', { class: 'firstrun' },
      h('div', { class: 'logo', 'aria-hidden': 'true' }, '>_'),
      h('h1', {}, 'PowerShell Academy'),
      h('p', { class: 'lead' },
        'Add this app to your Home Screen first, then start learning, so your progress lives in the installed app.'),
      h('ol', { class: 'steps' }, steps.map((s) => h('li', {}, s))),
      h('p', { class: 'muted small' },
        'Why: browsers may delete a website\'s saved data if you don\'t visit for a while. Installed apps are safer. ',
        'The installed app keeps its own progress, separate from this browser tab.'),
      h('button', { class: 'btn ghost', onclick: () => {
        ctx.store.update((s) => { s.flags.firstRunDismissed = true; });
        onContinue();
      } }, 'Continue in the browser anyway')));
}
