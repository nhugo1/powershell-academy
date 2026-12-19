// Completion moment: a short overlay with a check mark and the XP earned.
// With "reduce motion" on, it appears without animation and is quieter.
import { h } from './dom.js';

export const reducedMotion = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** celebrate('Lesson complete', '+10 XP'). Tap anywhere or wait to close. */
export function celebrate(title, sub = '') {
  document.querySelector('.celebrate')?.remove();
  const still = reducedMotion();
  const sparks = still ? [] : Array.from({ length: 12 }, (_, i) =>
    h('span', { class: 'spark', style: `--a:${i * 30}deg;--d:${i % 3}` }));
  const el = h('div', { class: `celebrate${still ? ' still' : ''}`, role: 'status', 'aria-live': 'polite', onclick: () => el.remove() },
    h('div', { class: 'celebrate-card' },
      h('div', { class: 'celebrate-mark', 'aria-hidden': 'true' }, sparks, h('span', { class: 'tick' }, '✓')),
      h('div', { class: 'celebrate-title' }, title),
      sub && h('div', { class: 'celebrate-sub' }, sub)));
  document.body.append(el);
  setTimeout(() => el.remove(), still ? 1500 : 1800);
}
