// Service worker: makes the app work offline after the first load.
//
// How updates work: bump VERSION (and src/version.js) on every deploy.
// The new worker precaches all files under a new cache name, waits, and the
// page offers an "Update" button. On activate, only caches starting with
// CACHE_PREFIX are deleted, never other projects' caches, and never the
// progress data (that lives in localStorage, not in caches).

const VERSION = '0.1.0';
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
  'src/ui/placeholder.js',
  'content/index.json',
  'content/section-01.json',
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
