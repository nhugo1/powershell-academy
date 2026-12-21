// Backup and restore of progress.
//
// Three export paths, because file support varies by browser:
//   1. download a .json file
//   2. Web Share sheet with the file (when navigator.canShare({files}) is true)
//   3. copy as text, and paste it back into the import box (always works)
//
// All three use the same text format, so any backup can be restored by pasting.
// The pure functions (makeBackup, parseBackup, validateState, diffSummary)
// have no browser dependencies and are unit tested.

import { CURRENT_SCHEMA, migrate } from './migrate.js';

export const BACKUP_APP = 'psacademy';
export const BACKUP_KIND = 'progress-backup';

export function makeBackup(state, nowMs = Date.now()) {
  return {
    app: BACKUP_APP,
    kind: BACKUP_KIND,
    schema: state.schema,
    exportedAt: new Date(nowMs).toISOString(),
    state,
  };
}

export function backupToText(state, nowMs) {
  return JSON.stringify(makeBackup(state, nowMs));
}

export function backupFileName(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const p = (n) => String(n).padStart(2, '0');
  return `psacademy-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isNumOrNull = (v) => v === null || isNum(v);

/** Check the shape of a (migrated) state. Returns a list of problems. */
export function validateState(s) {
  const errs = [];
  if (!isObj(s)) return ['state is not an object'];
  if (!Number.isInteger(s.schema)) errs.push('schema is missing');
  if (!isNum(s.xp) || s.xp < 0) errs.push('xp must be a number 0 or more');
  if (typeof s.lastRoute !== 'string' || !s.lastRoute.startsWith('#/')) errs.push('lastRoute is invalid');

  if (!isObj(s.lessons)) errs.push('lessons must be an object');
  else for (const [id, l] of Object.entries(s.lessons)) {
    if (!isObj(l) || !Number.isInteger(l.step) || l.step < 0 || typeof l.done !== 'boolean') {
      errs.push(`lesson ${id} is invalid`);
    }
  }
  for (const group of ['quizzes', 'pbqs', 'turns', 'exams', 'bosses', 'danger']) {
    if (!isObj(s[group])) { errs.push(`${group} must be an object`); continue; }
    for (const [id, r] of Object.entries(s[group])) {
      if (!isObj(r) || !isNum(r.best) || !isNum(r.attempts)) errs.push(`${group}.${id} is invalid`);
    }
  }
  if (!isObj(s.streak) || !isNum(s.streak.current) || !isNum(s.streak.best)) errs.push('streak is invalid');
  if (!isObj(s.badges)) errs.push('badges must be an object');
  if (!isObj(s.review)) errs.push('review must be an object');
  else for (const [id, r] of Object.entries(s.review)) {
    if (!isObj(r) || !Number.isInteger(r.box) || !isNum(r.due)) errs.push(`review item ${id} is invalid`);
  }
  if (!isObj(s.backup) || !isNumOrNull(s.backup.lastAt)) errs.push('backup info is invalid');
  return errs;
}

/**
 * Parse pasted text or file contents.
 * Accepts the backup wrapper, or a bare state object.
 * Returns { ok: true, state, exportedAt } or { ok: false, errors: [...] }.
 */
export function parseBackup(text, nowMs = Date.now()) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, errors: ['The box is empty.'] };
  let data;
  try {
    data = JSON.parse(text.trim());
  } catch {
    return { ok: false, errors: ['This is not valid backup text. Paste the whole text, from the first { to the last }.'] };
  }
  let raw = data;
  let exportedAt = null;
  if (isObj(data) && 'app' in data) {
    if (data.app !== BACKUP_APP) return { ok: false, errors: [`This backup is from a different app ("${data.app}").`] };
    if (data.kind !== BACKUP_KIND) return { ok: false, errors: ['This is not a progress backup.'] };
    raw = data.state;
    exportedAt = typeof data.exportedAt === 'string' ? data.exportedAt : null;
  }
  if (isObj(raw) && Number.isInteger(raw.schema) && raw.schema > CURRENT_SCHEMA) {
    return { ok: false, errors: ['This backup was made by a newer version of the app. Update the app (close and reopen it) and try again.'] };
  }
  const m = migrate(raw, nowMs);
  if (!m.ok) return { ok: false, errors: ['The backup could not be read (' + m.error + ').'] };
  const errors = validateState(m.state);
  if (errors.length) return { ok: false, errors };
  return { ok: true, state: m.state, exportedAt };
}

/** Numbers shown in the import preview: current vs incoming. */
export function diffSummary(current, incoming) {
  const doneCount = (s) => Object.values(s.lessons).filter((l) => l.done).length;
  return [
    { label: 'XP', from: current.xp, to: incoming.xp },
    { label: 'Lessons done', from: doneCount(current), to: doneCount(incoming) },
    { label: 'Badges', from: Object.keys(current.badges).length, to: Object.keys(incoming.badges).length },
    { label: 'Review items', from: Object.keys(current.review).length, to: Object.keys(incoming.review).length },
    { label: 'Best streak', from: current.streak.best, to: incoming.streak.best },
    { label: 'Last saved', from: fmtDate(current.updatedAt), to: fmtDate(incoming.updatedAt) },
  ];
}

export function fmtDate(ms) {
  if (!isNum(ms)) return 'never';
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Whole days since `ms` (null if never). */
export function daysSince(ms, nowMs = Date.now()) {
  if (!isNum(ms)) return null;
  return Math.floor((nowMs - ms) / 86400000);
}

/**
 * Should we nag about backups? True if the last backup is 7+ days old, or
 * there was never one and the learner has had progress for 7+ days.
 */
export function needsBackupReminder(state, nowMs = Date.now()) {
  const last = state.backup.lastAt;
  if (last != null) return daysSince(last, nowMs) >= 7;
  const hasProgress = state.xp > 0 || Object.keys(state.lessons).length > 0;
  return hasProgress && daysSince(state.createdAt, nowMs) >= 7;
}

// ---------- browser-only helpers below ----------

export function downloadBackup(state) {
  const text = backupToText(state);
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = backupFileName();
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function canShareFile() {
  try {
    if (!navigator.canShare) return false;
    const f = new File(['{}'], 'test.json', { type: 'application/json' });
    return navigator.canShare({ files: [f] });
  } catch {
    return false;
  }
}

/** Resolves true if shared, false if the user cancelled. */
export async function shareBackup(state) {
  const file = new File([backupToText(state)], backupFileName(), { type: 'application/json' });
  try {
    await navigator.share({ files: [file], title: 'PowerShell Academy backup' });
    return true;
  } catch (e) {
    if (e && e.name === 'AbortError') return false;
    throw e;
  }
}

/** Resolves true if the clipboard write worked. Callers fall back to a text box. */
export async function copyText(text) {
  try {
    if (!navigator.clipboard) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
