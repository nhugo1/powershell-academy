// Temporary screens for tabs whose features arrive in later milestones.
import { h, mount } from './dom.js';

export function renderTerminalPlaceholder(view) {
  mount(view,
    h('h1', {}, 'Terminal'),
    h('div', { class: 'terminal-banner' }, 'Simulated PowerShell. Close to the real thing, but not identical.'),
    h('p', { class: 'muted' }, 'The practice terminal arrives in the next update (milestone 2).'));
}

export function renderReviewPlaceholder(view) {
  mount(view,
    h('h1', {}, 'Review'),
    h('p', { class: 'muted' }, 'Questions you miss in quizzes will come back here after 1, 3 and 7 days. Arrives in milestone 5.'));
}
