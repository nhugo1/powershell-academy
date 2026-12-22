// The progress state schema, its defaults, and migrations between versions.
//
// To change the schema:
//   1. bump CURRENT_SCHEMA
//   2. add MIGRATIONS[oldVersion] = (state) => newState
//   3. update defaultState()
// Never remove a migration: old backups must keep importing.

export const CURRENT_SCHEMA = 1;

/** A fresh state object. `nowMs` is injectable for tests. */
export function defaultState(nowMs = Date.now()) {
  return {
    schema: CURRENT_SCHEMA,
    createdAt: nowMs,
    updatedAt: nowMs,
    lastRoute: '#/learn',
    // lessonId -> { step: number, done: boolean, doneAt: number|null }
    lessons: {},
    // quiz/pbq/boss/danger id -> { best: number, attempts: number, doneAt: number|null }
    quizzes: {},
    pbqs: {},
    // "Your turn" typing steps: stepId -> { best, attempts, doneAt, hints, shown }
    turns: {},
    // midterm / section exams: examId -> { best (%), attempts, fails, passedAt, skippedAt, seen: [questionIds], current }
    exams: {},
    bosses: {},
    danger: {},
    xp: 0,
    // streak: active-day count, best ever, and the last active local day 'YYYY-MM-DD'
    streak: { current: 0, best: 0, lastDay: null },
    // badgeId -> timestamp earned
    badges: {},
    // questionId -> { box: 1|2|3, due: timestamp }
    review: {},
    // Daily drill: itemId -> timestamp it was last drilled
    drill: {},
    // counters for badges
    stats: { reviewCorrect: 0 },
    // highest rank index already announced (so rank-ups are shown once)
    rankSeen: 0,
    backup: { lastAt: null, lastMethod: null },
    flags: { firstRunDismissed: false, persistAsked: false },
  };
}

// MIGRATIONS[n] turns a schema-n state into a schema-(n+1) state.
const MIGRATIONS = {
  // Schema 0 = anything saved without a schema number (pre-release builds).
  0: (s) => ({ ...s, schema: 1 }),
};

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Add any keys present in `defaults` but missing in `target`, recursively.
 * Existing values are never overwritten.
 */
export function fillDefaults(target, defaults) {
  const out = isPlainObject(target) ? { ...target } : {};
  for (const [k, dv] of Object.entries(defaults)) {
    if (!(k in out)) out[k] = structuredClone(dv);
    else if (isPlainObject(dv) && isPlainObject(out[k]) && Object.keys(dv).length) {
      out[k] = fillDefaults(out[k], dv);
    }
  }
  return out;
}

/**
 * Bring any saved state up to CURRENT_SCHEMA.
 * Returns { ok: true, state } or { ok: false, error }.
 * A state from a NEWER app version is refused, so we never overwrite it.
 */
export function migrate(input, nowMs = Date.now()) {
  if (!isPlainObject(input)) return { ok: false, error: 'not-an-object' };
  let s = structuredClone(input);
  let v = Number.isInteger(s.schema) ? s.schema : 0;
  if (v > CURRENT_SCHEMA) return { ok: false, error: 'newer-schema', schema: v };
  while (v < CURRENT_SCHEMA) {
    const step = MIGRATIONS[v];
    if (!step) return { ok: false, error: 'no-migration-from-' + v };
    s = step(s);
    v += 1;
  }
  s = fillDefaults(s, defaultState(nowMs));
  s.schema = CURRENT_SCHEMA;
  return { ok: true, state: s };
}
