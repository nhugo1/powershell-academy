// Spot the Danger: a script, one line per entry. Lines with a "risk" field
// ("high" or "medium") are the dangerous ones. The learner taps the lines
// they would not run, then answers a question about each risky line.
// Pure logic, unit tested in tests/engine/danger.test.js.
//
// Content shape (content/section-NN.json, "danger": [...]):
//   { id, title, intro, xp, source,
//     lines: [ { code, risk: "high"|"medium"|null, why, q: { q, options, answer } } ] }

/** Indexes of the risky lines. */
export const riskyLines = (script) => script.lines.flatMap((l, i) => (l.risk ? [i] : []));

/**
 * Compare the tapped lines with the risky ones.
 * Returns { hits, misses, falseAlarms } as arrays of line indexes.
 */
export function scoreFlags(script, tapped) {
  const risky = new Set(riskyLines(script));
  const t = new Set(tapped);
  return {
    hits: [...risky].filter((i) => t.has(i)),
    misses: [...risky].filter((i) => !t.has(i)),
    falseAlarms: [...t].filter((i) => !risky.has(i)).sort((a, b) => a - b),
  };
}

/**
 * Points: one per risky line found, one per question answered right,
 * minus one per false alarm (never below 0). XP scales with the points.
 */
export function dangerResult(script, flags, correctAnswers) {
  const questions = script.lines.filter((l) => l.risk && l.q).length;
  const max = riskyLines(script).length + questions;
  const points = Math.max(0, flags.hits.length + correctAnswers - flags.falseAlarms.length);
  return { points, max, xp: max ? Math.round((script.xp * points) / max) : 0 };
}
