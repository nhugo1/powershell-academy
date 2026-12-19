// Output formatting: how objects become text on screen.
//
// Rules (verified; see tests/golden and views.json):
// 1. If the first object's type has a predefined view (Get-Service,
//    Get-Process, Get-ChildItem ...), that view is used.
// 2. Otherwise: 4 or fewer properties -> table, 5 or more -> list,
//    decided by the FIRST object.
// 3. Format-Table / Format-List produce "format objects", not the original
//    objects. That is why they belong at the END of a pipeline.
//
// Details matched against PowerShell 7.7.1 captures:
// - A table header is underlined with dashes as long as the header text.
// - In tables WITHOUT a view, numbers, booleans and enums are right-aligned.
//   Columns of a predefined view are left-aligned unless the view says otherwise.
// - Text longer than a fixed column width is cut and ends with "…".
// - Arrays show at most 4 items: {a, b, c, d…}
// - Doubles in table cells show 3 decimals (900.5 -> 900.500); lists and
//   plain output show the normal value (900.5).

import { pushAll } from './util.js';
import {
  TYPES, HIDDEN, PSDouble, PSEnum, PSDate, PSHashtable, ScriptBlock, isPSObject, isNumber,
  toStr, formatDateFull, formatN, roundHalfEven, typeNamesOf,
} from './values.js';

export const CONSOLE_WIDTH = 120;
const ENUM_LIMIT = 4; // $FormatEnumerationLimit

export const FORMAT_TYPES = {
  start: 'Microsoft.PowerShell.Commands.Internal.Format.FormatStartData',
  groupStart: 'Microsoft.PowerShell.Commands.Internal.Format.GroupStartData',
  entry: 'Microsoft.PowerShell.Commands.Internal.Format.FormatEntryData',
  groupEnd: 'Microsoft.PowerShell.Commands.Internal.Format.GroupEndData',
  end: 'Microsoft.PowerShell.Commands.Internal.Format.FormatEndData',
};
const FORMAT_TYPE_SET = new Set(Object.values(FORMAT_TYPES));

/** Case-insensitive property read. */
export function getProp(obj, name) {
  if (!isPSObject(obj)) return undefined;
  if (name in obj) return obj[name];
  const key = Object.keys(obj).find((k) => k.toLowerCase() === String(name).toLowerCase());
  return key === undefined ? undefined : obj[key];
}

// Calculated columns used by the Get-Process view (PowerShell source):
//   [long]($_.NPM / 1024)          "{0:N2}" -f [float]($_.PM / 1MB)  ...
const CALC = {
  npmK: (o) => String(roundHalfEven((getProp(o, 'NPM') ?? 0) / 1024)),
  pmM: (o) => formatN(Math.fround((getProp(o, 'PM') ?? 0) / 1048576), 2),
  wsM: (o) => formatN(Math.fround((getProp(o, 'WS') ?? 0) / 1048576), 2),
  cpuS: (o) => formatN(Math.fround(Number(getProp(o, 'CPU') ?? 0)), 2),
};

// ---------------- cell text ----------------

function arrayText(arr) {
  const shown = arr.slice(0, ENUM_LIMIT).map((x) => toStr(x));
  return '{' + shown.join(', ') + (arr.length > ENUM_LIMIT ? '…' : '') + '}';
}

/** Text for a value inside a table cell. */
export function cellText(v) {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return arrayText(v);
  if (v instanceof PSDouble) return formatTableDouble(v.v);
  return toStr(v);
}

function formatTableDouble(x) {
  // Golden: 900.5 -> 900.500, 93.2083333333333 -> 93.208 (pwsh 7.4-7.7)
  return x.toFixed(3);
}

/** Text for a value in a list. */
export function listText(v) {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return arrayText(v);
  return toStr(v);
}

const rightAlignedType = (v) => isNumber(v) || typeof v === 'boolean' || v instanceof PSEnum;

// ---------------- views ----------------

export function createFormatter(viewData) {
  const views = viewData.views;

  function findView(obj) {
    for (const t of typeNamesOf(obj)) {
      let v = views[t];
      if (v?.sameAs) v = { ...views[v.sameAs], ...v };
      if (v) return v;
    }
    return null;
  }

  /**
   * Which table an object belongs to. Objects that share a view (folders and
   * files) stay in one table; objects without a view keep using the table of
   * the first such object (golden: gci-ps-test, gsv-ft-select).
   */
  function runKey(obj) {
    for (const t of typeNamesOf(obj)) if (views[t]) return views[t].sameAs || t;
    return '(no view)';
  }

  /** Visible property names of an object. */
  const propsOf = (o) => (isPSObject(o) ? Object.keys(o) : []);

  // ---------- table ----------
  /**
   * columns: [{ label, get: (obj) => text-or-value, width?, align? }]
   * opts.autosize: ignore fixed widths and size to content.
   * opts.typeAlign: pick alignment from value types (tables without a view).
   */
  function renderTable(objs, columns, opts = {}) {
    const rows = objs.map((o) => columns.map((c) => {
      const raw = c.get(o);
      return { raw, text: typeof raw === 'string' && c.calc ? raw : cellText(raw) };
    }));
    const cols = columns.map((c, i) => {
      let align = c.align;
      if (!align) {
        if (opts.typeAlign) {
          const first = rows.find((r) => r[i].raw !== null && r[i].raw !== undefined);
          align = first && rightAlignedType(first[i].raw) ? 'right' : 'left';
        } else align = 'left';
      }
      const content = Math.max(c.label.length, ...rows.map((r) => r[i].text.length), 0);
      const width = c.width && !opts.autosize ? c.width : content;
      return { ...c, align, width };
    });
    // The last column gets whatever space is left, without padding.
    const used = cols.slice(0, -1).reduce((n, c) => n + c.width + 1, 0);
    const last = cols[cols.length - 1];
    // Rows are kept one character narrower than the console (golden: gps-group, 119 of 120).
    last.width = Math.min(last.width, Math.max(1, CONSOLE_WIDTH - 1 - used));

    const fit = (text, w) => (text.length > w ? text.slice(0, Math.max(0, w - 1)) + '…' : text);
    const cell = (text, c, isLast) => {
      const t = fit(text, c.width);
      if (c.align === 'right') return t.padStart(c.width);
      return isLast ? t : t.padEnd(c.width);
    };
    const line = (texts) => texts.map((t, i) => cell(t, cols[i], i === cols.length - 1)).join(' ').replace(/\s+$/, '');
    const out = [];
    if (!opts.hideHeaders) {
      out.push(line(cols.map((c) => c.label)));
      out.push(line(cols.map((c) => '-'.repeat(c.label.length))));
    }
    for (const r of rows) out.push(line(r.map((x) => x.text)));
    return out;
  }

  function viewColumns(view) {
    return view.table.map((c) => ({
      label: c.label || c.prop,
      width: c.width,
      align: c.align || 'left',
      calc: !!c.calc,
      get: c.calc ? CALC[c.calc] : (o) => getProp(o, c.prop),
    }));
  }

  function propColumns(names) {
    return names.map((n) => {
      if (n && typeof n === 'object') return { label: n.label, get: n.get };
      return { label: n, get: (o) => getProp(o, n) };
    });
  }

  // ---------- list ----------
  function renderList(objs, getEntries) {
    const out = [];
    objs.forEach((o, idx) => {
      if (idx > 0) out.push('');
      const entries = getEntries(o);
      const w = Math.max(0, ...entries.map((e) => e.label.length));
      for (const e of entries) {
        const [first, ...rest] = listText(e.value).split('\n');
        out.push((e.label.padEnd(w) + ' : ' + first).replace(/\s+$/, ''));
        for (const r of rest) out.push(' '.repeat(w + 3) + r);
      }
    });
    return out;
  }

  const viewListEntries = (view) => (o) => view.list.map((e) => {
    const prop = typeof e === 'string' ? e : e.prop;
    return { label: (typeof e === 'object' && e.label) || prop, value: getProp(o, prop) };
  });
  const allListEntries = (names) => (o) => (names || propsOf(o)).map((n) => ({ label: n, value: getProp(o, n) }));

  // ---------- grouping (e.g. "Directory: C:\Temp") ----------
  function withGroups(objs, view, renderChunk) {
    if (!view?.groupBy) return ['', ...renderChunk(objs)];
    const g = view.groupBy;
    const out = [];
    let i = 0;
    while (i < objs.length) {
      const key = toStr(getProp(objs[i], g.prop));
      const chunk = [];
      while (i < objs.length && toStr(getProp(objs[i], g.prop)) === key) chunk.push(objs[i++]);
      const shown = g.strip ? key.replace(g.strip, '') : key;
      out.push('', g.label + shown, '', ...renderChunk(chunk));
    }
    return out;
  }

  // ---------- public: Format-Table / Format-List / default ----------

  /** Format-Table. props: array of names or {label,get}; null = view or default. */
  function formatTableLines(objs, { props = null, autosize = false, hideHeaders = false } = {}) {
    if (objs.length === 0) return [];
    const view = findView(objs[0]);
    if (!props && view?.table) {
      return withGroups(objs, view, (chunk) => renderTable(chunk, viewColumns(view), { autosize, hideHeaders }));
    }
    const names = props || propsOf(objs[0]);
    return ['', ...renderTable(objs, propColumns(names), { typeAlign: true, autosize, hideHeaders })];
  }

  /** Format-List. props: array of names, or ['*'], or null = view/default. */
  function formatListLines(objs, { props = null } = {}) {
    if (objs.length === 0) return [];
    const view = findView(objs[0]);
    if (!props && view?.list) return withGroups(objs, view, (chunk) => renderList(chunk, viewListEntries(view)));
    const all = props && props.length === 1 && props[0] === '*';
    const names = all ? null : props;
    return withGroups(objs, view, (chunk) => renderList(chunk, allListEntries(names)));
  }

  /** The default formatting for objects of one kind (Out-Default). */
  function formatObjects(objs) {
    const view = findView(objs[0]);
    if (view?.table) return formatTableLines(objs);
    if (view?.list && !view.table) return formatListLines(objs);
    const n = propsOf(objs[0]).length;
    if (n === 0) return objs.map(() => '');
    return n <= 4 ? formatTableLines(objs) : formatListLines(objs);
  }

  /**
   * Out-Default: turn everything a statement output into lines of text.
   * Returns { lines, error? } -- error when format objects are out of order.
   */
  function formatOutput(items) {
    const lines = [];
    let i = 0;
    let trailingBlank = false;
    while (i < items.length) {
      const v = items[i];
      if (v === null || v === undefined) { i++; continue; }
      if (isFormatRecord(v)) {
        const type = v[TYPES][0];
        if (type === FORMAT_TYPES.start && v[HIDDEN]?.lines) {
          pushAll(lines, v[HIDDEN].lines);
          // skip the rest of this Format-* output
          i++;
          while (i < items.length && isFormatRecord(items[i]) && items[i][TYPES][0] !== FORMAT_TYPES.start) i++;
          trailingBlank = true;
          continue;
        }
        return {
          lines,
          error: `The object of type "${type}" is not valid or not in the correct sequence. This is likely caused by a user-specified "format-*" command which is conflicting with the default formatting.`,
        };
      }
      if (isPSObject(v)) {
        const key = runKey(v);
        const run = [];
        while (i < items.length && isPSObject(items[i]) && !isFormatRecord(items[i]) && runKey(items[i]) === key) run.push(items[i++]);
        pushAll(lines, formatObjects(run));
        trailingBlank = true;
        continue;
      }
      if (v instanceof PSHashtable) {
        pushAll(lines, ['', ...renderTable(v.entries().map(([k, val]) => ({ Name: k, Value: val })), propColumns(['Name', 'Value']), {})]);
        i++;
        trailingBlank = true;
        continue;
      }
      if (trailingBlank) { lines.push(''); trailingBlank = false; }
      if (v instanceof PSDate) lines.push('', formatDateFull(v.d), '');
      else if (v instanceof ScriptBlock) lines.push(v.text.replace(/^\{|\}$/g, ''));
      else pushAll(lines, toStr(v).split('\n'));
      i++;
    }
    if (trailingBlank) lines.push('');
    return { lines };
  }

  /**
   * Columns for a small preview table (pipeline visualizer): the type's view
   * columns if it has one, else its first `max` properties.
   * Returns { columns: [{ label, get }], more: number of hidden properties }.
   */
  function previewColumns(obj, max = 4) {
    const view = findView(obj);
    if (view?.table) return { columns: viewColumns(view), more: 0 };
    const names = propsOf(obj);
    return { columns: propColumns(names.slice(0, max)), more: Math.max(0, names.length - max) };
  }

  return { formatOutput, formatTableLines, formatListLines, findView, renderTable, propColumns, previewColumns };
}

export function isFormatRecord(v) {
  return isPSObject(v) && FORMAT_TYPE_SET.has(v[TYPES]?.[0]);
}

/** Normalize text for comparing with golden files. */
export function normalizeOutput(text) {
  return text
    .replace(/\r/g, '')
    .replace(/\u202f/g, ' ') // .NET's narrow no-break space before AM/PM
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '');
}
