// XP rules. All XP changes go through these functions, so the rules live in
// one place. Each returns the XP awarded (0 if nothing new was earned).

export const XP = {
  lesson: 10,        // finishing a lesson the first time
  quizCorrect: 5,    // per correct answer, only above your previous best
  hintCost: 10,      // each PBQ hint used lowers that PBQ's reward
};

/** Lesson finished. */
export function awardLesson(store, lessonId) {
  let got = 0;
  store.update((s) => {
    const r = s.lessons[lessonId] ||= { step: 0, done: false, doneAt: null };
    if (!r.done) { r.done = true; r.doneAt = Date.now(); s.xp += XP.lesson; got = XP.lesson; }
  });
  return got;
}

/** Quiz finished with `score` correct answers out of `total`. */
export function awardQuiz(store, quizId, score, total) {
  let got = 0;
  store.update((s) => {
    const r = s.quizzes[quizId] ||= { best: 0, attempts: 0, doneAt: null, total };
    r.attempts++;
    r.total = total;
    if (score > r.best) { got = (score - r.best) * XP.quizCorrect; r.best = score; s.xp += got; }
    if (!r.doneAt) r.doneAt = Date.now();
  });
  return got;
}

/** PBQ (or boss) solved. kind: 'pbqs' | 'bosses'. Only the first solve pays. */
export function awardPbq(store, kind, id, baseXp, hintsUsed) {
  let got = 0;
  store.update((s) => {
    const r = s[kind][id] ||= { best: 0, attempts: 0, doneAt: null };
    r.attempts++;
    const earned = Math.max(Math.round(baseXp / 2), baseXp - hintsUsed * XP.hintCost);
    if (earned > r.best) { got = earned - r.best; r.best = earned; s.xp += got; }
    if (!r.doneAt) r.doneAt = Date.now();
  });
  return got;
}

/** Record a hint so leaving and coming back does not reset the count. */
export function noteHint(store, kind, id, n) {
  store.update((s) => {
    const r = s[kind][id] ||= { best: 0, attempts: 0, doneAt: null };
    r.hints = Math.max(r.hints || 0, n);
  });
}

/** Spot the Danger finished with `earned` XP (already scaled by score). Best only. */
export function awardDanger(store, id, earned) {
  let got = 0;
  store.update((s) => {
    const r = s.danger[id] ||= { best: 0, attempts: 0, doneAt: null };
    r.attempts++;
    if (earned > r.best) { got = earned - r.best; r.best = earned; s.xp += got; }
    if (!r.doneAt) r.doneAt = Date.now();
  });
  return got;
}
