// Loads teaching content from /content.
// content/index.json lists the parts and sections in order. Adding a section
// means adding a section-NN.json file and one entry in index.json: no code.

let indexCache = null;
const sectionCache = new Map();

async function getJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`Could not load ${path} (${res.status})`);
  return res.json();
}

export async function loadIndex() {
  indexCache ||= await getJson('content/index.json');
  return indexCache;
}

export async function loadSection(id) {
  if (sectionCache.has(id)) return sectionCache.get(id);
  const idx = await loadIndex();
  const entry = idx.sections.find((s) => s.id === id);
  if (!entry) throw new Error('Unknown section ' + id);
  const data = await getJson('content/' + entry.file);
  sectionCache.set(id, data);
  return data;
}

export async function loadAllSections() {
  const idx = await loadIndex();
  return Promise.all(idx.sections.map((s) => loadSection(s.id)));
}

/** Find the section and lesson for a lesson id like "s01-l2". */
export async function findLesson(lessonId) {
  for (const sec of await loadAllSections()) {
    const i = sec.lessons.findIndex((l) => l.id === lessonId);
    if (i >= 0) return { section: sec, lesson: sec.lessons[i], index: i };
  }
  return null;
}

/** The section that owns an item id like "s01-p2" (ids start with the section id). */
export async function sectionOf(itemId) {
  const secId = String(itemId).split('-')[0];
  return loadSection(secId);
}

/**
 * Cmdlet names used in a section's code (for the terminal's chip bar), in
 * order of first use. Taken from content, so new sections need no code.
 */
export function sectionCommands(sec, max = 8) {
  const out = [];
  const add = (code) => { for (const m of String(code || '').matchAll(/\b[A-Z][a-z]+-[A-Z][A-Za-z]+\b/g)) if (!out.includes(m[0])) out.push(m[0]); };
  for (const l of sec.lessons) for (const st of l.steps) if (st.type === 'code') add(st.code);
  for (const p of sec.pbqs || []) for (const c of p.solution || []) add(c);
  return out.slice(0, max);
}
