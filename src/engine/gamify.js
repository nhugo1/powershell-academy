// Ranks, streak, review scheduling and badges. Pure functions on the saved
// state (no DOM), so they are unit tested. `now` is a timestamp in ms.

const DAY = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------- ranks
// XP needed for each rank. The whole course pays about 8,700 XP if everything is
// done perfectly (lessons 5, Your turn 10, tickets, bosses, exams 50/100), and a normal
// run ends near 7,500-8,300. So: Junior Sysadmin (the second highest rank) is reached
// by finishing the course. Sysadmin, the last rank, also needs `grind` XP earned from
// Daily drills (3 XP per right answer) and Reviews (2 XP): about 25-30 sessions. That
// part cannot be skipped by a perfect course, so the last tier is a grind on purpose.
// Numbered levels (1-20) sit between the ranks and show steady progress.
export const RANKS = [
  { name: 'Tier 1 Tech', xp: 0 },
  { name: 'Tier 1.5 Tech', xp: 1400 },
  { name: 'Tier 2 Tech', xp: 3600 },
  { name: 'Junior Sysadmin', xp: 7000 },
  { name: 'Sysadmin', xp: 8000, grind: 480 },
];
export const MAX_LEVEL = 20;

/** Numbered level 1..20: curved, so early levels come quickly. */
export function levelFor(xp) {
  const top = RANKS[RANKS.length - 1].xp;
  const at = (n) => Math.round(top * Math.pow((n - 1) / (MAX_LEVEL - 1), 1.3));
  let level = 1;
  for (let n = 2; n <= MAX_LEVEL; n++) if (xp >= at(n)) level = n;
  return { level, levelAt: at(level), levelNext: level < MAX_LEVEL ? at(level + 1) : null };
}

/**
 * { index, name, next (rank or null), toNext (XP), progress (0..1), grindNeed, grindHave, level... }
 * `grind` is the XP the learner earned from drills and reviews. A rank with a grind
 * requirement needs both the XP and the grind XP.
 */
export function rankFor(xp, grind = 0) {
  let index = 0;
  RANKS.forEach((r, i) => { if (xp >= r.xp && grind >= (r.grind || 0)) index = i; });
  const cur = RANKS[index];
  const next = RANKS[index + 1] || null;
  const grindNeed = next?.grind || 0;
  const xpPart = next ? Math.min(1, (xp - cur.xp) / (next.xp - cur.xp)) : 1;
  const grindPart = grindNeed ? Math.min(1, grind / grindNeed) : 1;
  const lv = levelFor(xp);
  // Level 20 belongs to the last rank: hold at 19 until the grind is done.
  if (next && lv.level >= MAX_LEVEL) { lv.level = MAX_LEVEL - 1; lv.levelNext = null; lv.levelHeld = true; }
  return {
    index,
    name: cur.name,
    next,
    toNext: next ? Math.max(0, next.xp - xp) : 0,
    grindNeed,
    grindHave: Math.min(grind, grindNeed),
    grindLeft: grindNeed ? Math.max(0, grindNeed - grind) : 0,
    progress: next ? Math.min(xpPart, grindPart) : 1,
    ...lv,
  };
}

// ---------------------------------------------------------------- streak
/** Local calendar day as 'YYYY-MM-DD'. */
export function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Whole calendar days from day key a to day key b. */
export function daysBetween(a, b) {
  const toUtc = (k) => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((toUtc(b) - toUtc(a)) / DAY);
}

// The streak forgives one missed day: active Monday and Wednesday keeps it.
// Two missed days in a row reset it. The streak counts active days.
const GRACE = 2; // largest gap (in days) between active days that keeps the streak

/** Record learning activity today. Mutates the state. */
export function markActive(s, now) {
  const today = dayKey(now);
  const st = s.streak;
  if (st.lastDay === today) return;
  const gap = st.lastDay ? daysBetween(st.lastDay, today) : Infinity;
  st.current = gap >= 1 && gap <= GRACE ? st.current + 1 : 1;
  st.best = Math.max(st.best, st.current);
  st.lastDay = today;
}

/** The streak to show now: 0 if it has already lapsed. */
export function currentStreak(s, now) {
  const st = s.streak;
  if (!st.lastDay) return 0;
  return daysBetween(st.lastDay, dayKey(now)) <= GRACE ? st.current : 0;
}

/** True if the streak would lapse unless the learner does something today. */
export function streakAtRisk(s, now) {
  const st = s.streak;
  return !!st.lastDay && st.current > 0 && daysBetween(st.lastDay, dayKey(now)) === GRACE;
}

// ---------------------------------------------------------------- review
// Leitner boxes: a missed question comes back after 1 day (box 1). Right
// answers move it to box 2 (3 days), then box 3 (7 days), then it graduates
// and leaves the queue. A wrong answer sends it back to box 1.
export const BOX_DAYS = { 1: 1, 2: 3, 3: 7 };

export function scheduleMiss(s, id, now) {
  s.review[id] = { box: 1, due: now + BOX_DAYS[1] * DAY };
}

/** Apply a review answer. Returns 'graduated' | 'promoted' | 'reset'. */
export function reviewAnswer(s, id, right, now) {
  const r = s.review[id];
  if (!r) return null;
  if (!right) { scheduleMiss(s, id, now); return 'reset'; }
  s.stats.reviewCorrect = (s.stats.reviewCorrect || 0) + 1;
  if (r.box >= 3) { delete s.review[id]; s.stats.reviewGraduated = (s.stats.reviewGraduated || 0) + 1; return 'graduated'; }
  r.box += 1;
  r.due = now + BOX_DAYS[r.box] * DAY;
  return 'promoted';
}

/**
 * The Daily drill: typed items (exam-bank questions and Your turn steps) from lessons
 * you have finished, that are not already waiting in Review. Least recently drilled
 * first (look-only sections only have text-graded typed items), spread across sections so one drill mixes old and new topics.
 * `rnd` is injectable so the choice can be tested.
 */
export function pickDrill(s, sections, n = 6, rnd = Math.random) {
  const groups = [];
  for (const sec of sections) {
    const ok = (lessonId) => !!s.lessons[lessonId]?.done;
    const ids = [
      ...(sec.examBank || []).filter((t) => t.checks && ok(t.lesson)).map((t) => t.id),
      ...sec.lessons.filter((l) => ok(l.id)).flatMap((l) => l.steps.filter((st) => st.type === 'yourturn').map((st) => st.id)),
    ].filter((id) => !s.review[id]);
    if (!ids.length) continue;
    // never drilled first (0), then the oldest; random order among equals
    ids.sort((a, b) => ((s.drill?.[a] || 0) - (s.drill?.[b] || 0)) || (rnd() - 0.5));
    groups.push(ids);
  }
  const picked = [];
  while (picked.length < n && groups.some((g) => g.length)) {
    const live = groups.filter((g) => g.length).sort(() => rnd() - 0.5);
    for (const g of live) { if (picked.length < n) picked.push(g.shift()); }
  }
  return picked;
}

/** Ids due now, oldest due first. */
export function dueReviews(s, now) {
  return Object.entries(s.review).filter(([, r]) => r.due <= now).sort((a, b) => a[1].due - b[1].due).map(([id]) => id);
}

/** Timestamp of the next item that is not due yet, or null. */
export function nextDue(s, now) {
  const later = Object.values(s.review).map((r) => r.due).filter((d) => d > now);
  return later.length ? Math.min(...later) : null;
}

// ---------------------------------------------------------------- badges
// `sections` is the loaded content (for section and part badges).
const done = (rec) => !!rec?.doneAt;
const lessonsDone = (s, sec) => sec.lessons.length > 0 && sec.lessons.every((l) => s.lessons[l.id]?.done);
const examOf = (s, id) => s.exams?.[id];
const finalOfSec = (sec) => (sec.exams || []).find((e) => e.kind === 'final');
const finalPassed = (s, sec) => { const f = finalOfSec(sec); return !f || !!examOf(s, f.id)?.passedAt; };
const sectionComplete = (s, sec) => lessonsDone(s, sec)
  && (!sec.quiz?.length || done(s.quizzes[`${sec.id}-quiz`]))
  && (sec.pbqs || []).concat(sec.exercises || []).every((p) => done(s.pbqs[p.id]))
  && (!sec.boss || done(s.bosses[sec.boss.id]))
  && finalPassed(s, sec);
const examRecs = (s) => Object.values(s.exams || {});
const typedClean = (s) => Object.values(s.turns || {}).filter((t) => t.doneAt && !t.hints && !t.shown).length;

/** Mastery stars for a section's exam: 0 none, 1 bronze (pass), 2 silver (best 90%+),
 *  3 gold (first attempt 90%+ and no Show me used in the section's Your turn steps). */
export function stars(s, sec) {
  const f = finalOfSec(sec);
  const r = f && examOf(s, f.id);
  if (!r?.passedAt) return 0;
  const usedShow = sec.lessons.some((l) => l.steps.some((st) => st.type === 'yourturn' && s.turns?.[st.id]?.shown));
  if (r.best >= 90 && (r.first || 0) >= 90 && !usedShow) return 3;
  return r.best >= 90 ? 2 : 1;
}

// Sections added later by splitting an older one are shown as 3b and 6b in the app; badges use the same label.
const LABEL = { 15: '6b', 16: '3b' };
const sectionBadge = (n) => ({
  id: `section-${n}`, icon: '✅', name: `Section ${LABEL[n] || n} complete`,
  desc: `Finish every lesson, the quiz, all tickets and exercises, the boss and the section exam of Section ${LABEL[n] || n}.`,
  test: (s, secs) => secs.some((sec) => sec.number === n && sectionComplete(s, sec)),
});

export const BADGES = [
  { id: 'first-lesson', icon: '📘', name: 'First steps', desc: 'Finish your first lesson.',
    test: (s) => Object.values(s.lessons).some((l) => l.done) },
  { id: 'first-ticket', icon: '🎫', name: 'Ticket closed', desc: 'Solve your first ticket.',
    test: (s) => Object.values(s.pbqs).some(done) },
  { id: 'no-hints', icon: '🧠', name: 'No hints needed', desc: 'Solve a ticket without using a hint.',
    test: (s) => Object.values(s.pbqs).concat(Object.values(s.bosses)).some((r) => done(r) && !r.hints) },
  { id: 'typed-it', icon: '⌨️', name: 'Typed it yourself', desc: 'Finish 10 Your turn steps with no hints and no Show me.',
    test: (s) => typedClean(s) >= 10 },
  { id: 'boss', icon: '🏆', name: 'Boss beaten', desc: 'Beat a section boss.',
    test: (s) => Object.values(s.bosses).some(done) },
  { id: 'perfect-quiz', icon: '💯', name: 'Perfect quiz', desc: 'Get every question right in a quiz on your first try.',
    test: (s) => Object.values(s.quizzes).some((q) => q.total && (q.first ?? 0) >= q.total) },
  { id: 'danger-eye', icon: '🛑', name: 'Eagle eye', desc: 'Spot every risky line with no false alarms.',
    test: (s) => Object.values(s.danger).some((d) => d.perfect) },
  { id: 'midterm', icon: '📝', name: 'Midterm passed', desc: 'Pass a midterm.',
    test: (s) => Object.entries(s.exams || {}).some(([id, r]) => id.endsWith('-mid') && r.passedAt) },
  { id: 'exam-sharp', icon: '🎯', name: 'Sharp', desc: 'Score 90% or more on an exam on your first attempt.',
    test: (s) => examRecs(s).some((r) => r.passedAt && (r.first || 0) >= 90) },
  { id: 'clean-sheet', icon: '🧼', name: 'Clean sheet', desc: 'Score 100% on a section exam.',
    test: (s) => Object.entries(s.exams || {}).some(([id, r]) => id.endsWith('-final') && r.best >= 100) },
  { id: 'comeback', icon: '💪', name: 'Comeback', desc: 'Fail an exam, then pass it.',
    test: (s) => examRecs(s).some((r) => r.passedAt && r.everFailed) },
  ...Array.from({ length: 16 }, (_, i) => sectionBadge(i + 1)),
  { id: 'part-a', icon: '🅰️', name: 'Part A mastered', desc: 'Pass the section exam of every Part A section.',
    test: (s, secs) => { const a = secs.filter((x) => x.part === 'A'); return a.length > 0 && a.every((sec) => finalPassed(s, sec) && lessonsDone(s, sec)); } },
  { id: 'streak-3', icon: '🔥', name: '3-day streak', desc: 'Learn on 3 days in a streak.',
    test: (s) => s.streak.best >= 3 },
  { id: 'streak-7', icon: '🔥', name: '7-day streak', desc: 'Learn on 7 days in a streak.',
    test: (s) => s.streak.best >= 7 },
  { id: 'streak-14', icon: '🔥', name: '14-day streak', desc: 'Learn on 14 days in a streak.',
    test: (s) => s.streak.best >= 14 },
  { id: 'reviewer', icon: '🔁', name: 'Reviewer', desc: 'Answer 10 review questions correctly.',
    test: (s) => (s.stats.reviewCorrect || 0) >= 10 },
  { id: 'review-25', icon: '🎓', name: 'It stuck', desc: 'Graduate 25 questions out of Review.',
    test: (s) => (s.stats.reviewGraduated || 0) >= 25 },
  { id: 'drill-30', icon: '🏋️', name: 'Daily grind', desc: 'Answer 30 Daily drill questions correctly.',
    test: (s) => (s.stats.drilled || 0) >= 30 },
  { id: 'tier-2', icon: '🎖️', name: 'Tier 2', desc: 'Reach the rank Tier 2 Tech.',
    test: (s) => s.xp >= RANKS[2].xp },
];

/** Badge ids that are earned by the state but not yet recorded. */
export function newBadges(s, sections) {
  return BADGES.filter((b) => !s.badges[b.id] && b.test(s, sections)).map((b) => b.id);
}
