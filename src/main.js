// App entry: storage, router, tab bar, service worker.
import { installFullscreenButton } from './ui/fullscreen.js';
import { createStore, memoryStorage, probeLocalStorage } from './state/store.js';
import { isStandalone, requestPersist, getPersisted } from './state/persist.js';
import { h, mount } from './ui/dom.js';
import { toast } from './ui/toast.js';
import { renderLearn } from './ui/learn.js';
import { renderSection } from './ui/section.js';
import { renderLesson } from './ui/lesson.js';
import { renderProfile } from './ui/profile.js';
import { renderFirstRun } from './ui/firstrun.js';
import { renderReview, renderDrill } from './ui/review.js';
import { celebrate } from './ui/celebrate.js';
import { loadAllSections } from './engine/content.js';
import { newBadges, BADGES, rankFor, dueReviews } from './engine/gamify.js';
import { renderTerminal } from './ui/terminal-screen.js';
import { renderQuiz } from './ui/quiz.js';
import { renderExam } from './ui/exam.js';
import { renderPbq, renderBoss } from './ui/pbq.js';
import { renderDanger } from './ui/danger.js';
import { renderExercise } from './ui/exercise.js';

// ---- storage ----
const ls = probeLocalStorage();
const store = createStore(ls || memoryStorage());

const view = document.getElementById('view');
const ctx = {
  store,
  storageMode: ls ? 'local' : 'memory',
  toast,
  navigate: (route) => { location.hash = route; },
};

// ---- rewards: badges, rank-ups, Review count ----
// Checked after every save. Sections are needed for the section and part badges.
let sections = [];
loadAllSections().then((x) => { sections = x; checkRewards(); }).catch(() => {});
let checking = false;
function checkRewards() {
  if (checking) return;
  checking = true;
  queueMicrotask(() => {
    try {
      const s = store.get();
      const ids = newBadges(s, sections);
      const rank = rankFor(s.xp, s.stats?.grindXp || 0);
      const rankUp = rank.index > s.rankSeen;
      if (ids.length || rankUp) {
        store.update((st) => {
          for (const id of ids) st.badges[id] = Date.now();
          if (rankUp) st.rankSeen = rank.index;
        });
      }
      if (ids.length) {
        const names = ids.map((id) => { const b = BADGES.find((x) => x.id === id); return `${b.icon} ${b.name}`; });
        // Let a completion overlay finish first.
        setTimeout(() => toast(`Badge earned: ${names.join(', ')}`), 1900);
      }
      if (rankUp) setTimeout(() => celebrate('Rank up!', rank.name), ids.length ? 2400 : 1900);
      updateReviewCount();
    } finally {
      checking = false;
    }
  });
}
function updateReviewCount() {
  const a = document.querySelector('#tabbar a[data-tab="review"]');
  if (!a) return;
  const n = dueReviews(store.get(), Date.now()).length;
  let dot = a.querySelector('.count');
  if (!n) { dot?.remove(); a.setAttribute('aria-label', 'Review'); return; }
  if (!dot) { dot = h('span', { class: 'count' }); a.append(dot); }
  dot.textContent = n > 9 ? '9+' : String(n);
  a.setAttribute('aria-label', `Review, ${n} due`);
}
store.subscribe(checkRewards);
ctx.refreshBadges = checkRewards;

// ---- routes ----
// Hash routes so the app works from any subpath (GitHub Pages).
// Each entry: [pattern, render function, tab to highlight]
const ROUTES = [
  [/^#\/learn$/, renderLearn, 'learn'],
  [/^#\/section\/([\w-]+)$/, renderSection, 'learn'],
  [/^#\/lesson\/([\w-]+)$/, renderLesson, 'learn'],
  [/^#\/quiz\/([\w-]+)$/, renderQuiz, 'learn'],
  [/^#\/exam\/([\w-]+)$/, renderExam, 'learn'],
  [/^#\/pbq\/([\w-]+)$/, renderPbq, 'learn'],
  [/^#\/boss\/([\w-]+)$/, renderBoss, 'learn'],
  [/^#\/danger\/([\w-]+)$/, renderDanger, 'learn'],
  [/^#\/ex\/([\w-]+)$/, renderExercise, 'learn'],
  [/^#\/terminal$/, renderTerminal, 'terminal'],
  [/^#\/review$/, renderReview, 'review'],
  [/^#\/drill$/, renderDrill, 'review'],
  [/^#\/profile(?:\/(\w+))?$/, renderProfile, 'profile'],
];

let renderToken = 0;
async function route() {
  const hash = location.hash || '#/learn';
  const match = ROUTES.find(([re]) => re.test(hash));
  if (!match) { location.replace('#/learn'); return; }
  const [re, render, tab] = match;
  const params = hash.match(re).slice(1);

  // Remember where the learner is, so reopening resumes exactly here.
  if (store.get().lastRoute !== hash) store.update((s) => { s.lastRoute = hash; });

  for (const a of document.querySelectorAll('#tabbar a')) {
    a.setAttribute('aria-current', a.dataset.tab === tab ? 'page' : 'false');
  }
  const token = ++renderToken;
  // Each screen draws into its own container. If the learner switches screens
  // while a slow one is still loading, its late output lands in a detached
  // container instead of painting over the new screen.
  const screen = h('div', { class: 'screen' });
  view.replaceChildren(screen);
  try {
    await render(screen, ctx, params);
  } catch (err) {
    if (token !== renderToken) return;
    console.error(err);
    mount(screen, h('h1', {}, 'Something went wrong'), h('p', { class: 'mono small' }, String(err.message || err)),
      h('a', { class: 'btn', href: '#/learn' }, 'Back to Learn'));
  }
  if (token === renderToken) window.scrollTo(0, 0);
  updateReviewCount(); // items become due as time passes
}

function start() {
  window.addEventListener('hashchange', route);
  // Resume: no hash on launch -> go to the last saved route.
  if (!location.hash) location.replace(store.get().lastRoute || '#/learn');
  route();
}

// ---- first run ----
if (!isStandalone() && !store.get().flags.firstRunDismissed) {
  document.body.classList.add('no-tabs');
  renderFirstRun(view, ctx, () => { document.body.classList.remove('no-tabs'); start(); });
} else {
  start();
}

// ---- persistent storage: ask on every launch until the browser grants it ----
// Browsers often refuse the first time (a new site has little "engagement") and
// accept later, so one early "no" must not be final. Best effort: the answer is
// shown on the Profile screen, and backups stay the real safety net.
if (ls) {
  getPersisted().then((already) => {
    if (already) return;
    return requestPersist().finally(() => store.update((s) => { s.flags.persistAsked = true; }));
  });
}

// ---- service worker ----
installFullscreenButton();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    const offer = (worker) => toast('A new version is ready.', {
      sticky: true,
      action: { label: 'Update', run: () => worker.postMessage({ type: 'SKIP_WAITING' }) },
    });
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w);
      });
    });
  }).catch((e) => console.warn('Service worker not registered', e));

  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    location.reload(); // progress is already saved; lastRoute restores the screen
  });
}
