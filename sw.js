// Service worker: makes the app work offline after the first load.
//
// How updates work: bump VERSION (and src/version.js) on every deploy.
// The new worker precaches all files under a new cache name, waits, and the
// page offers an "Update" button. On activate, only caches starting with
// CACHE_PREFIX are deleted, never other projects' caches, and never the
// progress data (that lives in localStorage, not in caches).

const VERSION = '0.29.0';
const CACHE_PREFIX = 'psacademy-static-';
const CACHE = CACHE_PREFIX + VERSION;

// Every file the app needs. tests/sw.test.js fails if a file is missing here.
const PRECACHE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'src/main.js',
  'src/version.js',
  'src/state/keys.js',
  'src/state/migrate.js',
  'src/state/store.js',
  'src/state/backup.js',
  'src/state/persist.js',
  'src/engine/content.js',
  'src/engine/progress.js',
  'src/ui/dom.js',
  'src/ui/markdown.js',
  'src/ui/toast.js',
  'src/ui/banners.js',
  'src/ui/learn.js',
  'src/ui/section.js',
  'src/ui/lesson.js',
  'src/ui/profile.js',
  'src/ui/firstrun.js',
  'src/ui/review.js',
  'src/ui/celebrate.js',
  'src/ui/exercise.js',
  'src/ui/terminal.js',
  'src/ui/terminal-screen.js',
  'src/ui/pipeviz.js',
  'src/ui/drawer.js',
  'src/ui/steps.js',
  'src/ui/yourturn.js',
  'src/ui/exam.js',
  'src/ui/fullscreen.js',
  'src/engine/exams.js',
  'src/ui/shuffle.js',
  'src/ui/quiz.js',
  'src/ui/pbq.js',
  'src/ui/danger.js',
  'src/engine/grader.js',
  'src/engine/xp.js',
  'src/engine/danger.js',
  'src/engine/gamify.js',
  'src/engine/exercise.js',
  'src/engine/sim.js',
  'src/ps/ast.js',
  'src/ps/binder.js',
  'src/ps/compare.js',
  'src/ps/complete.js',
  'src/ps/errors.js',
  'src/ps/util.js',
  'src/ps/statements.js',
  'src/ps/scope.js',
  'src/ps/control.js',
  'src/ps/functions.js',
  'src/ps/convert.js',
  'src/ps/evaluator.js',
  'src/ps/format.js',
  'src/ps/lexer.js',
  'src/ps/machine.js',
  'src/ps/netsort.js',
  'src/ps/parser.js',
  'src/ps/shell.js',
  'src/ps/strings.js',
  'src/ps/values.js',
  'src/ps/cmdlets/services.js',
  'src/ps/cmdlets/filesystem.js',
  'src/ps/cmdlets/pipeline.js',
  'src/ps/cmdlets/output.js',
  'src/ps/cmdlets/extras.js',
  'src/ps/cmdlets/verbs.js',
  'src/ps/formatop.js',
  'src/ps/statics.js',
  'src/ps/cmdlets/data.js',
  'content/machine.json',
  'content/views.json',
  'content/ps-params.json',
  'content/ps-aliases.json',
  'content/help.json',
  'content/ps-members.json',
  'content/index.json',
  'content/section-01.json',
  'content/section-02.json',
  'content/section-03.json',
  'content/section-16.json',
  'content/section-04.json',
  'content/section-05.json',
  'content/section-06.json',
  'content/section-15.json',
  'content/section-07.json',
  'content/section-08.json',
  'content/section-09.json',
  'content/section-10.json',
  'content/section-11.json',
  'content/section-12.json',
  'content/section-13.json',
  'content/section-14.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE.map((p) => new Request(p, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((n) => n.startsWith(CACHE_PREFIX) && n !== CACHE)
      .map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

// Cache first for our own files; fall back to the network; for page
// navigations offline, serve the cached app shell.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      return await fetch(req);
    } catch (err) {
      if (req.mode === 'navigate') {
        const shell = await cache.match('index.html');
        if (shell) return shell;
      }
      throw err;
    }
  })());
});
