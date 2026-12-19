import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, memoryStorage } from '../../src/state/store.js';
import { KEYS, PREFIX } from '../../src/state/keys.js';
import { CURRENT_SCHEMA } from '../../src/state/migrate.js';

test('update saves immediately and a new store reloads it (resume)', () => {
  const ls = memoryStorage();
  const a = createStore(ls);
  a.update((s) => { s.lastRoute = '#/lesson/s01-l1'; s.lessons['s01-l1'] = { step: 1, done: false, doneAt: null }; });
  const b = createStore(ls);
  assert.equal(b.get().lastRoute, '#/lesson/s01-l1');
  assert.equal(b.get().lessons['s01-l1'].step, 1);
});

test('all keys written use the app prefix', () => {
  const ls = memoryStorage();
  createStore(ls).update((s) => { s.xp = 5; });
  for (const k of ls.keys()) assert.ok(k.startsWith(PREFIX), k);
});

test('corrupt saved data is moved aside, not deleted', () => {
  const ls = memoryStorage();
  ls.setItem(KEYS.state, '{not json');
  const st = createStore(ls, { now: () => 123 });
  assert.equal(st.get().xp, 0);
  assert.equal(ls.getItem(PREFIX + 'corrupt:123'), '{not json');
});

test('a save from a newer version is never overwritten', () => {
  const ls = memoryStorage();
  const newer = JSON.stringify({ schema: CURRENT_SCHEMA + 1, xp: 999 });
  ls.setItem(KEYS.state, newer);
  const st = createStore(ls);
  assert.equal(st.blockedReason(), 'newer-schema');
  st.update((s) => { s.xp = 1; });
  assert.equal(ls.getItem(KEYS.state), newer);
});

test('reset removes only this app\'s keys', () => {
  const ls = memoryStorage();
  ls.setItem('other-project:data', 'keep me');
  const st = createStore(ls);
  st.update((s) => { s.xp = 50; });
  ls.setItem(KEYS.history, '["Get-Service"]');
  st.reset();
  assert.equal(ls.getItem('other-project:data'), 'keep me');
  assert.equal(ls.getItem(KEYS.history), null);
  assert.equal(st.get().xp, 0);
});

test('a failing storage does not crash the app', () => {
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); }, removeItem() {} };
  const st = createStore(broken);
  assert.equal(st.update((s) => { s.xp = 1; }), false);
  assert.equal(st.get().xp, 1);
});
