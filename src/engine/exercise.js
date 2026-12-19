// "Order the steps" and "Fix the script" exercises (Part B and C, where the
// simulator does not run the code). Pure grading functions, unit tested.
//
//   { type: 'order', steps: ['first', 'second', ...] }          steps in the right order
//   { type: 'fix', lines: [...], broken: 2, fixes: [...], answer: 0 }
//        the learner taps the broken line, then picks the right fix for it

/**
 * Index of the first wrong position, or -1 if the order is right.
 * `ex.alsoAccept` lists other correct orders (as step indexes) when some steps
 * may be swapped; the learner is told about the longest right start.
 */
export function firstWrong(ex, order) {
  const right = [ex.steps.map((_, i) => i), ...(ex.alsoAccept || [])];
  let best = 0;
  for (const want of right) {
    let i = 0;
    while (i < order.length && order[i] === want[i]) i++;
    if (i === want.length && order.length === want.length) return -1;
    best = Math.max(best, i);
  }
  return Math.min(best, ex.steps.length);
}

/** Is `line` the broken line? */
export const isBrokenLine = (ex, line) => line === ex.broken;

/** Is fix option `j` the right one? */
export const isRightFix = (ex, j) => j === ex.answer;

/** The script with the broken line replaced by the right fix. */
export function fixedScript(ex) {
  return ex.lines.map((l, i) => (i === ex.broken ? ex.fixes[ex.answer] : l));
}

/** The stages of an exercise: a boss of type 'review' has several. */
export const stagesOf = (ex) => (ex.type === 'review' ? ex.stages : [ex]);
