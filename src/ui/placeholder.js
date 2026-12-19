// Temporary screens for tabs whose features arrive in later milestones.
import { h, mount } from './dom.js';

export function renderReviewPlaceholder(view) {
  mount(view,
    h('h1', {}, 'Review'),
    h('p', { class: 'muted' }, 'Questions you miss in quizzes will come back here after 1, 3 and 7 days. Arrives in milestone 5.'));
}
