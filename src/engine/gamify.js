// Ranks, streak, review scheduling and badges. Pure functions on the saved
// state (no DOM), so they are unit tested. `now` is a timestamp in ms.

const DAY = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------- ranks
// XP needed for each rank. Part A (sections 1-4) is worth roughly 1,500 XP,
// the whole course roughly 5,000.
export const RANKS = [
  { name: 'Tier 1 Tech', xp: 0 },
  { name: 'Tier 1.5 Tech', xp: 300 },
  { name: 'Tier 2 Tech', xp: 1000 },
  { name: 'Sysadmin Apprentice', xp: 2200 },
  { name: 'Sysadmin', xp: 3600 },
];

/** { index, name, next (rank or null), toNext (XP), progress (0..1) } */
export function rankFor(xp) {
  let index = 0;
  RANKS.forEach((r, i) => { if (xp >= r.xp) index = i; });
  const cur = RANKS[index];
  const next = RANKS[index + 1] || null;
  return {
    index,
    name: cur.name,
    next,
    toNext: next ? next.xp - xp : 0,
    progress: next ? (xp - cur.xp) / (next.xp - cur.xp) : 1,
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
  if (r.box >= 3) { delete s.review[id]; return 'graduated'; }
  r.box += 1;
  r.due = now + BOX_DAYS[r.box] * DAY;
  return 'promoted';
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
const sectionComplete = (s, sec) => lessonsDone(s, sec)
  && (!sec.quiz?.length || done(s.quizzes[`${sec.id}-quiz`]))
  && (sec.pbqs || []).concat(sec.exercises || []).every((p) => done(s.pbqs[p.id]))
  && (!sec.boss || done(s.bosses[sec.boss.id]));

export const BADGES = [
  { id: 'first-lesson', icon: '📘', name: 'First steps', desc: 'Finish your first lesson.',
    test: (s) => Object.values(s.lessons).some((l) => l.done) },
  { id: 'first-ticket', icon: '🎫', name: 'Ticket closed', desc: 'Solve your first ticket.',
    test: (s) => Object.values(s.pbqs).some(done) },
  { id: 'no-hints', icon: '🧠', name: 'No hints needed', desc: 'Solve a ticket without using a hint.',
    test: (s) => Object.values(s.pbqs).concat(Object.values(s.bosses)).some((r) => done(r) && !r.hints) },
  { id: 'boss', icon: '🏆', name: 'Boss beaten', desc: 'Beat a section boss.',
    test: (s) => Object.values(s.bosses).some(done) },
  { id: 'perfect-quiz', icon: '💯', name: 'Perfect quiz', desc: 'Get every question right in a quiz.',
    test: (s) => Object.values(s.quizzes).some((q) => q.total && q.best >= q.total) },
  { id: 'danger-eye', icon: '🛑', name: 'Eagle eye', desc: 'Spot every risky line with no false alarms.',
    test: (s) => Object.values(s.danger).some((d) => d.perfect) },
  { id: 'section', icon: '✅', name: 'Section complete', desc: 'Finish every lesson, the quiz, all tickets and exercises, and the boss of one section.',
    test: (s, secs) => secs.some((sec) => sectionComplete(s, sec)) },
  { id: 'part-a', icon: '🅰️', name: 'Part A done', desc: 'Finish every lesson in Part A.',
    test: (s, secs) => { const a = secs.filter((x) => x.part === 'A'); return a.length > 0 && a.every((sec) => lessonsDone(s, sec)); } },
  { id: 'streak-3', icon: '🔥', name: '3-day streak', desc: 'Learn on 3 days in a streak.',
    test: (s) => s.streak.best >= 3 },
  { id: 'streak-7', icon: '🔥', name: '7-day streak', desc: 'Learn on 7 days in a streak.',
    test: (s) => s.streak.best >= 7 },
  { id: 'reviewer', icon: '🔁', name: 'Reviewer', desc: 'Answer 10 review questions correctly.',
    test: (s) => (s.stats.reviewCorrect || 0) >= 10 },
  { id: 'tier-2', icon: '🎖️', name: 'Tier 2', desc: 'Reach the rank Tier 2 Tech.',
    test: (s) => s.xp >= RANKS[2].xp },
];

/** Badge ids that are earned by the state but not yet recorded. */
export function newBadges(s, sections) {
  return BADGES.filter((b) => !s.badges[b.id] && b.test(s, sections)).map((b) => b.id);
}
