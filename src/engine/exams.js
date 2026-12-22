// Midterm and section exams: pure rules (no DOM), unit tested.
//
// A section may have `exams` (midterm, final) and an `examBank` of typed
// questions, each tagged with the lesson it tests. An attempt draws
// `perLesson` questions for every covered lesson, preferring ones the learner
// has not seen yet, so a retake is not the same paper.
// A paper is capped at MAX_QUESTIONS so a long section is not an endless exam on a phone: every lesson gets
// one question and the spare places go to random lessons (up to `perLesson` each).
// PASS: at least 85% right AND, for every lesson that was asked two or more questions, at least one right.

export const PASS_PCT = 85;
export const MAX_QUESTIONS = 15;
export const FAILS_BEFORE_SKIP = 3; // after this many failed attempts in a row, "unlock anyway" is offered

export const examsOf = (sec) => sec.exams || [];
export const midtermOf = (sec) => examsOf(sec).find((e) => e.kind === 'midterm') || null;
export const finalOf = (sec) => examsOf(sec).find((e) => e.kind === 'final') || null;
export const findExam = (sec, id) => examsOf(sec).find((e) => e.id === id) || null;

/** Lesson ids an exam covers: the lessons up to `after` (midterm) or all of them. */
export function coveredLessons(sec, exam) {
  const ids = sec.lessons.map((l) => l.id);
  if (exam.kind === 'midterm') return ids.slice(0, ids.indexOf(exam.after) + 1);
  return ids;
}

/** Lessons that are asked about: the covered ones, minus any the exam skips (look-only lessons). */
export const testedLessons = (sec, exam) => coveredLessons(sec, exam).filter((id) => !(exam.skip || []).includes(id));

/** Passed, or unlocked anyway after repeated fails. */
export const examPassed = (state, examId) => {
  const r = state.exams?.[examId];
  return !!(r && (r.passedAt || r.skippedAt));
};

/** Every question id the learner has been asked in any exam of this section. */
export function seenIds(state, sec) {
  const out = new Set();
  for (const e of examsOf(sec)) for (const id of state.exams?.[e.id]?.seen || []) out.add(id);
  return out;
}

/** How many questions each tested lesson gets on one paper: { lessonId: count }. */
export function examPlan(sec, exam, rand = Math.random) {
  const lessons = testedLessons(sec, exam);
  const per = exam.perLesson || 2;
  const plan = Object.fromEntries(lessons.map((id) => [id, per]));
  if (lessons.length * per <= MAX_QUESTIONS) return plan;
  for (const id of lessons) plan[id] = 1;
  let spare = MAX_QUESTIONS - lessons.length;
  const order = lessons.map((id) => [rand(), id]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  for (let round = 1; round < per && spare > 0; round++) {
    for (const id of order) { if (spare <= 0) break; plan[id]++; spare--; }
  }
  return plan;
}

/** How many questions a paper has (for the intro screen and the tests). */
export const examSize = (sec, exam) => Object.values(examPlan(sec, exam)).reduce((a, b) => a + b, 0);

/**
 * Choose the questions for one attempt, in lesson order.
 * `rand` returns a number in [0, 1) (injectable for tests).
 */
export function drawQuestions(sec, exam, state, rand = Math.random) {
  const seen = seenIds(state, sec);
  const plan = examPlan(sec, exam, rand);
  const out = [];
  for (const lessonId of testedLessons(sec, exam)) {
    const pool = (sec.examBank || []).filter((q) => q.lesson === lessonId);
    // Unseen questions first, each group in random order.
    const shuffle = (a) => a.map((q) => [rand(), q]).sort((x, y) => x[0] - y[0]).map((p) => p[1]);
    const ordered = shuffle(pool.filter((q) => !seen.has(q.id))).concat(shuffle(pool.filter((q) => seen.has(q.id))));
    out.push(...ordered.slice(0, plan[lessonId]));
  }
  return out;
}

/** results: { questionId: boolean }. */
export function scoreExam(questions, results) {
  const total = questions.length;
  const right = questions.filter((q) => results[q.id]).length;
  const pct = total ? (right / total) * 100 : 0;
  const lessons = {};
  for (const q of questions) {
    const l = lessons[q.lesson] ||= { right: 0, total: 0 };
    l.total++;
    if (results[q.id]) l.right++;
  }
  // A lesson asked only one question cannot fail the paper on its own: the 85% mark covers it.
  const missedLessons = Object.entries(lessons).filter(([, v]) => v.right === 0 && v.total >= 2).map(([k]) => k);
  const weakLessons = Object.entries(lessons).filter(([, v]) => v.right < v.total).map(([k]) => k);
  return { total, right, pct, lessons, missedLessons, weakLessons, passed: total > 0 && pct >= PASS_PCT && missedLessons.length === 0 };
}

// ---------------------------------------------------------------- gating
/** Is lesson number `index` of the section locked behind an unpassed midterm? */
export function lessonLocked(state, sec, index) {
  const m = midtermOf(sec);
  if (!m) return false;
  const k = sec.lessons.findIndex((l) => l.id === m.after);
  return index > k && !examPassed(state, m.id);
}

/** Can the learner start this exam now? Returns { ok, reason }. */
export function examAvailable(state, sec, exam) {
  const need = coveredLessons(sec, exam);
  if (!need.every((id) => state.lessons[id]?.done)) return { ok: false, reason: 'Finish every lesson it covers first.' };
  if (exam.kind === 'final') {
    const m = midtermOf(sec);
    if (m && !examPassed(state, m.id)) return { ok: false, reason: 'Pass the midterm first.' };
  }
  return { ok: true, reason: '' };
}
