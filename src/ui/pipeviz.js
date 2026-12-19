// Pipeline visualizer: shows what came out of each stage of a pipeline.
// The shell keeps every stage's objects (result.stages), so this only draws.
import { h } from './dom.js';
import { typeNamesOf, toStr, isPSObject } from '../ps/values.js';

const SHOW = 5; // objects listed per stage

/** One short label for an object: "ServiceController: Spooler". */
function label(o) {
  if (o === null || o === undefined) return '$null';
  if (!isPSObject(o)) return `${typeof o === 'string' ? 'String' : shortType(typeNamesOf(o)[0])}: ${toStr(o)}`;
  const type = shortType(typeNamesOf(o)[0]);
  const name = o.Name ?? o.ProcessName ?? o.Path ?? Object.values(o)[0];
  return `${type}: ${toStr(name)}`;
}

const shortType = (t) => String(t || 'Object').split('.').pop().replace(/#.*/, '');

export function renderPipeline(stages) {
  return h('ol', { class: 'pipeviz' }, stages.map((s, i) => h('li', {},
    h('div', { class: 'pv-cmd mono' }, (i > 0 ? '| ' : '') + s.text),
    h('div', { class: 'pv-count small' }, `${s.objects.length} object${s.objects.length === 1 ? '' : 's'} out`),
    s.objects.length ? h('ul', { class: 'pv-objs mono small' },
      s.objects.slice(0, SHOW).map((o) => h('li', {}, label(o))),
      s.objects.length > SHOW ? h('li', { class: 'muted' }, `… and ${s.objects.length - SHOW} more`) : null) : null)));
}
