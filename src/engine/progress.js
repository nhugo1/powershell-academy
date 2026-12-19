// Pure functions that answer "what is locked / in progress / done?"
// from the saved state and the loaded content. No DOM here (unit tested).

export function lessonStatus(state, lesson) {
  const l = state.lessons[lesson.id];
  if (!l) return 'new';
  return l.done ? 'done' : 'in-progress';
}

export function sectionDone(state, section) {
  return section.lessons.length > 0 && section.lessons.every((l) => state.lessons[l.id]?.done);
}

/**
 * Status of every section in order: 'locked' | 'new' | 'in-progress' | 'done'.
 * A section unlocks when the previous section's lessons are all done.
 */
export function sectionStatuses(state, sections) {
  const out = [];
  let prevDone = true;
  for (const sec of sections) {
    let status;
    if (sectionDone(state, sec)) status = 'done';
    else if (!prevDone) status = 'locked';
    else if (sec.lessons.some((l) => state.lessons[l.id])) status = 'in-progress';
    else status = 'new';
    out.push({ id: sec.id, status });
    prevDone = status === 'done';
  }
  return out;
}
