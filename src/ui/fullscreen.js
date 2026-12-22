// Full screen toggle: a small corner button that hides the browser's own bars.
// Uses the Fullscreen API (desktop browsers incl. Brave, Android Chrome/Brave).
// iPhone Safari has no such API for web pages, so the button is not shown there;
// the installed Home Screen app is already full screen.
import { h } from './dom.js';

const root = () => document.documentElement;
const supported = () => !!(root().requestFullscreen && document.fullscreenEnabled !== false);
const active = () => !!document.fullscreenElement;

async function toggle() {
  try {
    if (active()) await document.exitFullscreen();
    else await root().requestFullscreen({ navigationUI: 'hide' });
  } catch { /* the browser refused (needs a tap, or blocked): nothing to do */ }
}

/** Add the button to the page. Safe to call once at start-up. */
export function installFullscreenButton() {
  const standalone = matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
  if (!supported() || standalone) return;
  const btn = h('button', { class: 'fs-btn', type: 'button', onclick: toggle, 'aria-label': 'Full screen' }, '⛶');
  const sync = () => {
    const on = active();
    btn.textContent = on ? '✕' : '⛶';
    btn.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    btn.title = btn.getAttribute('aria-label');
  };
  document.addEventListener('fullscreenchange', sync);
  sync();
  document.body.append(btn);
}
