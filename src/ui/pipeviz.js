// Pipeline visualizer: after each "|" stage, a small table of the objects
// that came out of it. The shell keeps every stage's objects (result.stages),
// so this only draws them. Tables use the same columns as PowerShell's
// default view of that type (or the first few properties).
import { h } from './dom.js';
import { typeNamesOf, isPSObject } from '../ps/values.js';
import { cellText } from '../ps/format.js';

const ROWS = 5; // objects shown per stage

const shortType = (t) => String(t || 'Object').split('.').pop().replace(/#.*/, '');

function stageTable(objs, formatter) {
  const shown = objs.slice(0, ROWS);
  const first = shown.find((o) => o !== null && o !== undefined);
  if (first === undefined) return null;
  let columns;
  let more = 0;
  if (isPSObject(first)) ({ columns, more } = formatter.previewColumns(first));
  else columns = [{ label: 'Value', get: (o) => o }];
  return h('div', { class: 'pv-table-wrap' },
    h('table', { class: 'pv-table mono' },
      h('thead', {}, h('tr', {}, columns.map((c) => h('th', {}, c.label)))),
      h('tbody', {}, shown.map((o) => h('tr', {}, columns.map((c) => {
        const v = isPSObject(o) || columns.length > 1 ? c.get(o) : o;
        return h('td', {}, typeof v === 'string' && c.calc ? v : cellText(v));
      }))))),
    more ? h('div', { class: 'small muted' }, `+ ${more} more propert${more === 1 ? 'y' : 'ies'} not shown`) : null);
}

export function renderPipeline(stages, formatter) {
  return h('ol', { class: 'pipeviz' }, stages.map((s, i) => {
    const n = s.objects.length;
    const first = s.objects.find((o) => o !== null && o !== undefined);
    const type = first === undefined ? '' : shortType(typeNamesOf(first)[0]);
    return h('li', {},
      h('div', { class: 'pv-cmd mono' }, (i > 0 ? '| ' : '') + s.text),
      h('div', { class: 'pv-count small' }, `${n} object${n === 1 ? '' : 's'} out${type ? ` · ${type}` : ''}`),
      stageTable(s.objects, formatter),
      n > ROWS ? h('div', { class: 'small muted' }, `… and ${n - ROWS} more`) : null);
  }));
}
