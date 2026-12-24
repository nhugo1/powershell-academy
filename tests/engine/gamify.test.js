// Ranks, streak, review boxes and badges.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../../src/state/migrate.js';
import {
  rankFor, RANKS, markActive, currentStreak, streakAtRisk, dayKey,
  scheduleMiss, reviewAnswer, dueReviews, nextDue, newBadges, BADGES,
} from '../../src/engine/gamify.js';

const DAY = 864e5;
const at = (y, m, d, hh = 12) => new Date(y, m - 1, d, hh).getTime();

test('rank thresholds and progress', () => {
  assert.equal(rankFor(0).name, 'Tier 1 Tech');
  assert.equal(rankFor(RANKS[1].xp - 1).index, 0);
  assert.equal(rankFor(RANKS[1].xp).name, 'Tier 1.5 Tech');
  assert.equal(rankFor(RANKS[2].xp).name, 'Tier 2 Tech');
  assert.equal(rankFor(99999).name, 'Junior Sysadmin');   // no drill XP: stuck below the last rank
  assert.equal(rankFor(99999, RANKS[4].grind).name, 'Sysadmin');
  assert.equal(rankFor(99999, RANKS[4].grind).next, null);
  const r = rankFor(150);
  assert.equal(r.toNext, RANKS[1].xp - 150);
  assert.ok(r.progress > 0 && r.progress < 1);
  assert.deepEqual(RANKS.map((x) => x.name), ['Tier 1 Tech', 'Tier 1.5 Tech', 'Tier 2 Tech', 'Junior Sysadmin', 'Sysadmin']);
});

test('the last rank needs drill and review XP, not just course XP', () => {
  const last = RANKS[RANKS.length - 1];
  assert.ok(last.grind >= 400 && last.grind <= 600);
  const r = rankFor(last.xp + 500, 0);
  assert.equal(r.name, 'Junior Sysadmin');
  assert.equal(r.grindLeft, last.grind);
  assert.ok(r.level < MAX_LEVEL && r.levelHeld);
  assert.equal(rankFor(last.xp + 500, last.grind - 1).name, 'Junior Sysadmin');
  assert.equal(rankFor(last.xp, last.grind).level, MAX_LEVEL);
  // drills (6 right answers = 18 XP) and reviews both count
  assert.ok(Math.ceil(last.grind / 18) >= 20 && Math.ceil(last.grind / 18) <= 30, 'about 20-30 full drills');
});

test('streak: consecutive days, same day, one missed day tolerated, two reset', () => {
  const s = defaultState();
  markActive(s, at(2026, 12, 1)); assert.equal(s.streak.current, 1);
  markActive(s, at(2026, 12, 1, 20)); assert.equal(s.streak.current, 1, 'same day counts once');
  markActive(s, at(2026, 12, 2)); assert.equal(s.streak.current, 2);
  // miss Dec 3
  assert.ok(streakAtRisk(s, at(2026, 12, 4)));
  assert.equal(currentStreak(s, at(2026, 12, 4)), 2, 'still alive after one missed day');
  markActive(s, at(2026, 12, 4)); assert.equal(s.streak.current, 3);
  // miss Dec 5 and 6
  assert.equal(currentStreak(s, at(2026, 12, 7)), 0, 'lapsed after two missed days');
  markActive(s, at(2026, 12, 7)); assert.equal(s.streak.current, 1);
  assert.equal(s.streak.best, 3);
});

test('streak crosses month and year boundaries by calendar day', () => {
  const s = defaultState();
  markActive(s, at(2026, 12, 31, 23));
  markActive(s, at(2027, 1, 1, 0));
  assert.equal(s.streak.current, 2);
  assert.equal(dayKey(at(2027, 1, 1, 0)), '2027-01-01');
});

test('review boxes: 1 day, 3 days, 7 days, then graduates; a miss resets', () => {
  const s = defaultState();
  const t0 = at(2026, 12, 1);
  scheduleMiss(s, 's01-q1', t0);
  assert.deepEqual(dueReviews(s, t0), []);
  assert.equal(nextDue(s, t0), t0 + DAY);
  assert.deepEqual(dueReviews(s, t0 + DAY), ['s01-q1']);
  assert.equal(reviewAnswer(s, 's01-q1', true, t0 + DAY), 'promoted');
  assert.equal(s.review['s01-q1'].box, 2);
  assert.equal(s.review['s01-q1'].due, t0 + 4 * DAY);
  assert.equal(reviewAnswer(s, 's01-q1', true, t0 + 4 * DAY), 'promoted');
  assert.equal(s.review['s01-q1'].due, t0 + 11 * DAY);
  assert.equal(reviewAnswer(s, 's01-q1', false, t0 + 11 * DAY), 'reset');
  assert.equal(s.review['s01-q1'].box, 1);
  s.review['s01-q1'].box = 3;
  assert.equal(reviewAnswer(s, 's01-q1', true, t0 + 12 * DAY), 'graduated');
  assert.equal(s.review['s01-q1'], undefined);
  assert.equal(s.stats.reviewCorrect, 3);
});

test('badges are earned from state and not repeated', () => {
  const sec = { id: 's01', number: 1, part: 'A', exams: [{ id: 's01-final', kind: 'final' }], lessons: [{ id: 's01-l1' }], quiz: [{}, {}], pbqs: [{ id: 's01-p1' }], boss: { id: 's01-boss' } };
  const s = defaultState();
  assert.deepEqual(newBadges(s, [sec]), []);
  s.lessons['s01-l1'] = { done: true };
  s.quizzes['s01-quiz'] = { best: 2, first: 2, total: 2, doneAt: 1 };
  s.exams['s01-final'] = { best: 100, first: 100, passedAt: 1, everFailed: false };
  s.exams['s01-mid'] = { best: 80, first: 60, passedAt: 1, everFailed: true };
  s.pbqs['s01-p1'] = { best: 50, doneAt: 1 };
  s.bosses['s01-boss'] = { best: 50, doneAt: 1, hints: 1 };
  s.danger['s01-d1'] = { best: 40, doneAt: 1, perfect: true };
  s.xp = RANKS[2].xp;
  const got = newBadges(s, [sec]);
  for (const id of ['first-lesson', 'first-ticket', 'no-hints', 'boss', 'perfect-quiz', 'danger-eye', 'section-1', 'part-a', 'tier-2', 'midterm', 'exam-sharp', 'clean-sheet', 'comeback']) {
    assert.ok(got.includes(id), id);
  }
  assert.ok(!got.includes('streak-3'));
  for (const id of got) s.badges[id] = 1;
  assert.deepEqual(newBadges(s, [sec]), []);
  assert.equal(new Set(BADGES.map((b) => b.id)).size, BADGES.length, 'unique ids');
});

test('no-hints badge needs a solve without hints', () => {
  const s = defaultState();
  s.pbqs['s01-p1'] = { best: 40, doneAt: 1, hints: 1 };
  assert.ok(!newBadges(s, []).includes('no-hints'));
});

// ---- v0.15: levels, reachable top rank, badge rules
import { levelFor, stars, MAX_LEVEL } from '../../src/engine/gamify.js';
import { readFileSync, readdirSync } from 'node:fs';

test('levels climb from 1 to 20 and line up with the top rank', () => {
  assert.equal(levelFor(0).level, 1);
  assert.equal(levelFor(RANKS[RANKS.length - 1].xp).level, MAX_LEVEL);
  let prev = 0;
  for (let xp = 0; xp <= 6000; xp += 50) { const l = levelFor(xp).level; assert.ok(l >= prev); prev = l; }
});

test('the top rank can be reached: it is below what the course pays', () => {
  const dir = new URL('../../content/', import.meta.url);
  let total = 0;
  for (const f of readdirSync(dir).filter((x) => /^section-\d+\.json$/.test(x))) {
    const d = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    total += d.lessons.length * 5 + (d.quiz?.length || 0) * 5;
    for (const p of [...(d.pbqs || []), ...(d.exercises || [])]) total += p.xp || 0;
    total += d.boss?.xp || 0;
    for (const x of d.danger || []) total += x.xp || 0;
    for (const l of d.lessons) for (const st of l.steps) if (st.type === 'yourturn') total += st.xp || 10;
    for (const e of d.exams || []) total += e.xp;
  }
  const top = RANKS[RANKS.length - 1].xp;
  assert.ok(top < total, `top rank ${top} must be below the course total ${total}`);
  assert.ok(top > total * 0.85, 'and not too easy');
  assert.ok(RANKS[3].xp <= total * 0.85, 'the second highest rank is reached by finishing the course normally');
});

test('badges: ids are unique, perfect quiz needs a first attempt, mastery stars', () => {
  const ids = BADGES.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length);
  const b = BADGES.find((x) => x.id === 'perfect-quiz');
  assert.ok(!b.test({ quizzes: { q: { total: 3, best: 3, first: 2 } } }));
  assert.ok(b.test({ quizzes: { q: { total: 3, best: 3, first: 3 } } }));
  const sec = { id: 's01', lessons: [{ id: 's01-l1', steps: [{ type: 'yourturn', id: 'y1' }] }], exams: [{ id: 's01-final', kind: 'final' }] };
  const st = (r, turns = {}) => ({ exams: { 's01-final': r }, turns });
  assert.equal(stars(st({ passedAt: 1, best: 86, first: 86 }), sec), 1);
  assert.equal(stars(st({ passedAt: 1, best: 92, first: 70 }), sec), 2);
  assert.equal(stars(st({ passedAt: 1, best: 92, first: 92 }), sec), 3);
  assert.equal(stars(st({ passedAt: 1, best: 92, first: 92 }, { y1: { shown: true } }), sec), 2);
});

// ---- Daily drill
import { pickDrill } from '../../src/engine/gamify.js';
test('pickDrill: only finished lessons, not already in Review, least recently drilled first, mixed sections', () => {
  const mk = (id, n) => ({ id, live: true, examBank: Array.from({ length: n }, (_, i) => ({ id: `${id}-x${i}`, lesson: `${id}-l1`, checks: [{}] })), lessons: [{ id: `${id}-l1`, steps: [{ type: 'yourturn', id: `${id}-y1` }] }] });
  const secs = [mk('s01', 5), mk('s02', 5), { id: 's03', live: false, examBank: [{ id: 's03-x', lesson: 's03-l1', checks: [{}] }], lessons: [{ id: 's03-l1', steps: [] }] }];
  const s = { lessons: { 's01-l1': { done: true }, 's02-l1': { done: true }, 's03-l1': { done: true } }, review: { 's01-x0': {} }, drill: { 's01-x1': 100 } };
  const ids = pickDrill(s, secs, 6, () => 0.5);
  assert.equal(ids.length, 6);
  assert.ok(!ids.includes('s01-x0'), 'items waiting in Review are skipped');
  assert.ok(pickDrill(s, [secs[2]], 6, () => 0.5).includes('s03-x'), 'look-only sections are included (text-graded items)');
  assert.ok(ids.some((i) => i.startsWith('s01')) && ids.some((i) => i.startsWith('s02')), 'mixes sections');
  assert.ok(!ids.includes('s01-x1'), 'recently drilled comes last');
  assert.deepEqual(pickDrill({ lessons: {}, review: {} }, secs, 6), [], 'nothing finished, nothing to drill');
});
