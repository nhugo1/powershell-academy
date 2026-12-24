// XP rules. All XP changes go through these functions, so the rules live in
// one place. Each returns the XP awarded (0 if nothing new was earned).
// Every award also counts as activity for the day streak.
import { markActive, reviewAnswer, scheduleMiss } from './gamify.js';

export const XP = {
  lesson: 5,         // finishing a lesson the first time (skills pay more than reading)
  quizCorrect: 5,    // per correct answer, only above your previous best
  hintCost: 10,      // each PBQ hint used lowers that PBQ's reward
  review: 2,         // per correct Review answer
  drill: 3,          // per correct Daily drill answer (typed, from lessons you finished)
  retryCost: 5,      // each wrong check on an Order/Fix exercise
};

/** Lesson finished. */
export function awardLesson(store, lessonId) {
  let got = 0;
  store.update((s) => {
    markActive(s, Date.now());
    const r = s.lessons[lessonId] ||= { step: 0, done: false, doneAt: null };
    if (!r.done) { r.done = true; r.doneAt = Date.now(); s.xp += XP.lesson; got = XP.lesson; }
  });
  return got;
}

/** Quiz finished with `score` correct answers out of `total`. */
export function awardQuiz(store, quizId, score, total) {
  let got = 0;
  store.update((s) => {
    markActive(s, Date.now());
    const r = s.quizzes[quizId] ||= { best: 0, attempts: 0, doneAt: null, total };
    r.attempts++;
    if (r.attempts === 1) r.first = score;   // 'Perfect quiz' counts a first attempt only
    r.total = total;
    if (score > r.best) { got = (score - r.best) * XP.quizCorrect; r.best = score; s.xp += got; }
    if (!r.doneAt) r.doneAt = Date.now();
  });
  return got;
}

/** PBQ, exercise or boss solved. kind: 'pbqs' | 'bosses'. Pays only above the best
 *  result. Hints and wrong checks (retries) lower the reward, never below half. */
export function awardPbq(store, kind, id, baseXp, hintsUsed, retries = 0) {
  let got = 0;
  store.update((s) => {
    markActive(s, Date.now());
    const r = s[kind][id] ||= { best: 0, attempts: 0, doneAt: null };
    r.attempts++;
    const earned = Math.max(Math.round(baseXp / 2), baseXp - hintsUsed * XP.hintCost - retries * XP.retryCost);
    if (earned > r.best) { got = earned - r.best; r.best = earned; s.xp += got; }
    if (!r.doneAt) r.doneAt = Date.now();
  });
  return got;
}

/**
 * An exam attempt finished. `score` comes from scoreExam; `questions` are the ids asked.
 * Records the attempt, clears the saved in-progress draw, and pays XP for a pass:
 * baseXp scaled by the score, best result only. Returns the XP awarded.
 */
export function awardExam(store, exam, score, askedIds, missedIds = []) {
  let got = 0;
  store.update((s) => {
    markActive(s, Date.now());
    const r = (s.exams ||= {})[exam.id] ||= { best: 0, attempts: 0, fails: 0, passedAt: null, skippedAt: null, seen: [], current: null };
    r.attempts++;
    if (r.attempts === 1) r.first = Math.round(score.pct);
    r.best = Math.max(r.best, Math.round(score.pct));
    r.seen = [...new Set([...(r.seen || []), ...askedIds])];
    r.current = null;
    for (const id of missedIds) scheduleMiss(s, id, Date.now());   // missed questions come back in Review
    if (score.passed) {
      r.fails = 0;
      if (!r.passedAt) r.passedAt = Date.now();
      const earned = Math.round(exam.xp * score.pct / 100);
      if (earned > (r.xpBest || 0)) { got = earned - (r.xpBest || 0); r.xpBest = earned; s.xp += got; }
    } else {
      r.fails = (r.fails || 0) + 1;
      r.everFailed = true;
    }
  });
  return got;
}

/** "Unlock anyway" after repeated fails: opens the next part, pays nothing, earns no badge. */
export function skipExam(store, examId) {
  store.update((s) => {
    const r = (s.exams ||= {})[examId] ||= { best: 0, attempts: 0, fails: 0, passedAt: null, skippedAt: null, seen: [], current: null };
    r.skippedAt = Date.now();
  });
}

/** Save or clear the in-progress draw so leaving the app does not re-roll the questions. */
export function saveExamProgress(store, examId, current) {
  store.update((s) => {
    const r = (s.exams ||= {})[examId] ||= { best: 0, attempts: 0, fails: 0, passedAt: null, skippedAt: null, seen: [], current: null };
    r.current = current;
  });
}

/** Record a hint so leaving and coming back does not reset the count. */
export function noteHint(store, kind, id, n) {
  store.update((s) => {
    const r = s[kind][id] ||= { best: 0, attempts: 0, doneAt: null };
    r.hints = Math.max(r.hints || 0, n);
  });
}

/** The learner used "Show me" on a Your turn step (it unlocks Next, and pays less). */
export function noteShown(store, kind, id) {
  store.update((s) => {
    const r = s[kind][id] ||= { best: 0, attempts: 0, doneAt: null };
    r.shown = true;
    scheduleMiss(s, id, Date.now());   // the concept comes back in Review
  });
}

/** Spot the Danger finished with `earned` XP (already scaled by score). Best only.
 *  `perfect`: every risky line found, no false alarms, every question right. */
export function awardDanger(store, id, earned, perfect = false) {
  let got = 0;
  store.update((s) => {
    markActive(s, Date.now());
    const r = s.danger[id] ||= { best: 0, attempts: 0, doneAt: null };
    r.attempts++;
    if (earned > r.best) { got = earned - r.best; r.best = earned; s.xp += got; }
    if (perfect) r.perfect = true;
    if (!r.doneAt) r.doneAt = Date.now();
  });
  return got;
}

/** A Review answer. Returns { got, outcome } (outcome from reviewAnswer). */
/** Daily drill answer: right = XP and the item rests; wrong = it joins the Review queue. */
export function awardDrill(store, id, right) {
  let got = 0;
  store.update((s) => {
    markActive(s, Date.now());
    s.drill = s.drill || {};
    s.drill[id] = Date.now();
    if (right) { got = XP.drill; s.xp += got; s.stats.drilled = (s.stats.drilled || 0) + 1; s.stats.grindXp = (s.stats.grindXp || 0) + got; }
    else scheduleMiss(s, id, Date.now());
  });
  return { got };
}

export function awardReview(store, id, right) {
  let got = 0;
  let outcome = null;
  store.update((s) => {
    markActive(s, Date.now());
    outcome = reviewAnswer(s, id, right, Date.now());
    if (right && outcome) { got = XP.review; s.xp += got; s.stats.grindXp = (s.stats.grindXp || 0) + got; }
  });
  return { got, outcome };
}
