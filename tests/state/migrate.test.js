import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrate, defaultState, CURRENT_SCHEMA, fillDefaults } from '../../src/state/migrate.js';
import { validateState } from '../../src/state/backup.js';

test('default state has the current schema', () => {
  assert.equal(defaultState(0).schema, CURRENT_SCHEMA);
});

test('a state without schema (v0) is migrated and filled with defaults', () => {
  const r = migrate({ xp: 40, lessons: { 's01-l1': { step: 2, done: false } } }, 0);
  assert.ok(r.ok);
  assert.equal(r.state.schema, CURRENT_SCHEMA);
  assert.equal(r.state.xp, 40);
  assert.equal(r.state.lessons['s01-l1'].step, 2);
  assert.deepEqual(r.state.backup, { lastAt: null, lastMethod: null });
});

test('missing nested keys are filled without overwriting existing ones', () => {
  const out = fillDefaults({ flags: { firstRunDismissed: true } }, defaultState(0));
  assert.equal(out.flags.firstRunDismissed, true);
  assert.equal(out.flags.persistAsked, false);
});

test('a state from a newer app version is refused', () => {
  const r = migrate({ schema: CURRENT_SCHEMA + 1 });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'newer-schema');
});

test('non-objects are refused', () => {
  for (const bad of [null, 5, 'x', []]) assert.equal(migrate(bad).ok, false);
});

test('migrate does not mutate its input', () => {
  const input = { xp: 1 };
  migrate(input);
  assert.deepEqual(input, { xp: 1 });
});

test('an older saved state without "turns" (Your turn progress) gets an empty one', () => {
  const old = defaultState(1000);
  delete old.turns;
  const r = migrate(old);
  assert.equal(r.ok, true);
  assert.deepEqual(r.state.turns, {});
  assert.deepEqual(validateState(r.state), []);
});
