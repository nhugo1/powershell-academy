// Every file the app needs offline must be listed in sw.js PRECACHE,
// and the service worker version must match src/version.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { APP_VERSION } from '../src/version.js';

const root = new URL('..', import.meta.url).pathname;
const sw = readFileSync(join(root, 'sw.js'), 'utf8');
const precache = [...sw.match(/const PRECACHE = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [relative(root, p)];
  });
}

test('all app files are precached', () => {
  const needed = [
    'index.html', 'manifest.webmanifest',
    ...['css', 'src', 'content', 'icons'].flatMap((d) => walk(join(root, d))),
  ].filter((f) => !f.endsWith('.md'));
  const missing = needed.filter((f) => !precache.includes(f));
  assert.deepEqual(missing, [], 'add these to PRECACHE in sw.js');
});

test('every precached file exists', () => {
  const absent = precache.filter((p) => p !== './' && !existsSync(join(root, p)));
  assert.deepEqual(absent, []);
});

test('service worker version matches app version', () => {
  assert.equal(sw.match(/const VERSION = '([^']+)'/)[1], APP_VERSION);
});

test('no absolute URLs in the shell (must work from a subpath)', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /(href|src)="\//);
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
  for (const v of [manifest.start_url, manifest.scope, ...manifest.icons.map((i) => i.src)]) {
    assert.ok(!v.startsWith('/'), v);
  }
});
