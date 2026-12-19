import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backupToText, parseBackup, validateState, diffSummary, needsBackupReminder, backupFileName } from '../../src/state/backup.js';
import { defaultState, CURRENT_SCHEMA } from '../../src/state/migrate.js';

const DAY = 86400000;

function sample() {
  const s = defaultState(1000);
  s.xp = 120;
  s.lessons['s01-l1'] = { step: 0, done: true, doneAt: 2000 };
  s.review['s01-q1'] = { box: 1, due: 5000 };
  return s;
}

test('copy-as-text round trip restores the same state', () => {
  const s = sample();
  const r = parseBackup(backupToText(s, 3000));
  assert.ok(r.ok, JSON.stringify(r.errors));
  assert.deepEqual(r.state, s);
  assert.equal(r.exportedAt, new Date(3000).toISOString());
});

test('pasted text with surrounding whitespace still imports', () => {
  assert.ok(parseBackup('\n  ' + backupToText(sample()) + '  \n').ok);
});

test('a bare state object (no wrapper) is accepted', () => {
  assert.ok(parseBackup(JSON.stringify(sample())).ok);
});

test('garbage, empty and wrong-app input are rejected with a message', () => {
  for (const bad of ['', '   ', 'hello', '{"app":"other","state":{}}', '{"app":"psacademy","kind":"x"}']) {
    const r = parseBackup(bad);
    assert.equal(r.ok, false, bad);
    assert.ok(r.errors.length > 0);
  }
});

test('a backup from a newer version is rejected', () => {
  const s = sample();
  s.schema = CURRENT_SCHEMA + 1;
  const r = parseBackup(JSON.stringify({ app: 'psacademy', kind: 'progress-backup', state: s }));
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /newer version/);
});

test('validation catches wrong types', () => {
  const s = sample();
  s.xp = -5;
  s.lessons.bad = { step: 'two', done: 'yes' };
  s.review.bad = { box: 1 };
  const errs = validateState(s);
  assert.ok(errs.some((e) => e.includes('xp')));
  assert.ok(errs.some((e) => e.includes('lesson bad')));
  assert.ok(errs.some((e) => e.includes('review item bad')));
});

test('diff summary compares current and incoming', () => {
  const rows = diffSummary(defaultState(0), sample());
  const xp = rows.find((r) => r.label === 'XP');
  assert.deepEqual([xp.from, xp.to], [0, 120]);
  assert.deepEqual(rows.find((r) => r.label === 'Lessons done').to, 1);
});

test('backup reminder after 7 days', () => {
  const s = sample(); // createdAt 1000, has progress, never backed up
  assert.equal(needsBackupReminder(s, 1000 + 6 * DAY), false);
  assert.equal(needsBackupReminder(s, 1000 + 7 * DAY), true);
  s.backup.lastAt = 1000 + 7 * DAY;
  assert.equal(needsBackupReminder(s, 1000 + 8 * DAY), false);
  assert.equal(needsBackupReminder(s, 1000 + 14 * DAY), true);
  assert.equal(needsBackupReminder(defaultState(0), 30 * DAY), false, 'no progress, no nag');
});

test('backup file name contains the date', () => {
  assert.match(backupFileName(Date.UTC(2026, 0, 5, 12)), /^psacademy-backup-2026-01-0[45]\.json$/);
});
