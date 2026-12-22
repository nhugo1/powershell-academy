// Cmdlets for files and data: Get-Item, Test-Path, Join-Path, Add-Content,
// Out-File, Import-Csv, Export-Csv, ConvertTo-Json, ConvertFrom-Json.
//
// Checked in pwsh 7.7.1: the -WhatIf wording ("Add Content", "Output to File",
// "Export-Csv"), Export-Csv quoting, ConvertTo-Json layout and depth warning
// (golden cases b07-*, b08-*). Files live in the simulated machine (machine.js)
// as lists of text lines.

import { PSError, MSG } from '../errors.js';
import {
  fullPath, getNode, canonicalPath, resolvePaths, fsObject, parentPath, leafName, nowIso, HIDDEN,
} from '../machine.js';
import { hasWildcard } from '../compare.js';
import {
  PSDouble, PSHashtable, PSDate, PSEnum, psObject, isPSObject, toStr, enumerate, num, formatDouble,
} from '../values.js';
import { inputPaths, resolveOrError } from './filesystem.js';
import { pushAll } from '../util.js';

const CUSTOM = ['System.Management.Automation.PSCustomObject', 'System.Object'];

/** Properties of an object as [name, value] pairs. */
const propsOf = (o) => (o instanceof PSHashtable ? o.entries() : Object.keys(o).map((k) => [k, o[k]]));

/** Write lines to a file (creating it), or append. Returns false if the folder is missing. */
export function writeFile(api, path, lines, { append = false } = {}) {
  const m = api.machine;
  const full = fullPath(m, path);
  const node = getNode(m, full);
  if (node && node.type === 'dir') {
    api.writeError(new PSError(`Access to the path '${canonicalPath(m, full)}' is denied.`, { category: 'PermissionDenied', verify: true }));
    return false;
  }
  if (node) {
    node.content = append ? [...(node.content || []), ...lines] : lines;
    delete node.length;
    node.lastWrite = nowIso();
    return true;
  }
  const parent = getNode(m, parentPath(full));
  if (!parent || parent.type !== 'dir') {
    api.writeError(new PSError(`Could not find a part of the path '${full}'.`, { category: 'WriteError' }));
    return false;
  }
  parent.children.push({ name: leafName(full), type: 'file', lastWrite: nowIso(), attrs: ['Archive'], content: lines });
  return true;
}

// ---------- CSV ----------

/** Split CSV text into rows of fields. Handles "quoted, fields" and "" inside quotes. */
export function parseCsv(lines, delimiter = ',') {
  const text = lines.join('\n');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let any = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false; else field += c;
    } else if (c === '"') { quoted = true; any = true; } else if (c === delimiter) { row.push(field); field = ''; any = true; } else if (c === '\n') {
      if (any || field !== '') { row.push(field); rows.push(row); }
      row = []; field = ''; any = false;
    } else { field += c; any = true; }
  }
  if (any || field !== '') { row.push(field); rows.push(row); }
  return rows;
}

const csvQuote = (v) => '"' + toStr(v).replace(/"/g, '""') + '"';

// ---------- JSON ----------

function jsonString(s) {
  return JSON.stringify(s); // JSON.stringify escapes " \ and control characters like PowerShell 7
}

function toJson(v, { depth, compress, level = 0, warn }) {
  const nl = compress ? '' : '\n';
  const ind = (n) => (compress ? '' : '  '.repeat(n));
  const colon = compress ? ':' : ': ';
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return String(v);
  if (v instanceof PSDouble) return formatDouble(v.v);
  if (typeof v === 'string') return jsonString(v);
  if (v instanceof PSDate) return jsonString(isoLocal(v.d));
  if (v instanceof PSEnum) return String(v.value);
  const isArr = Array.isArray(v);
  const isObj = v instanceof PSHashtable || isPSObject(v);
  if (!isArr && !isObj) return jsonString(toStr(v));
  if (level > depth) { warn(); return jsonString(toStr(v)); }
  if (isArr) {
    if (v.length === 0) return '[]';
    const items = v.map((x) => ind(level + 1) + toJson(x, { depth, compress, level: level + 1, warn }));
    return '[' + nl + items.join(',' + nl) + nl + ind(level) + ']';
  }
  const props = propsOf(v);
  if (props.length === 0) return '{}';
  const items = props.map(([k, x]) => ind(level + 1) + jsonString(String(k)) + colon + toJson(x, { depth, compress, level: level + 1, warn }));
  return '{' + nl + items.join(',' + nl) + nl + ind(level) + '}';
}

function isoLocal(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** A parsed JSON value as PowerShell objects. */
function fromJson(v, asHashtable) {
  if (v === null) return null;
  if (typeof v === 'number') return Number.isInteger(v) ? num(v) : new PSDouble(v);
  // PowerShell 7 turns ISO date text like "2026-12-19T06:31:00" into a DateTime (checked in pwsh 7.7.1).
  // Dates with a Z or an offset depend on the time zone, so those stay text here.
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(v)) return new PSDate(new Date(v));
  if (typeof v === 'string' || typeof v === 'boolean') return v;
  if (Array.isArray(v)) return v.map((x) => fromJson(x, asHashtable));
  if (asHashtable) {
    const h = new PSHashtable();
    for (const [k, x] of Object.entries(v)) h.set(k, fromJson(x, true));
    return h;
  }
  const props = {};
  for (const [k, x] of Object.entries(v)) props[k] = fromJson(x, false);
  return psObject(CUSTOM, props);
}

export default [
  {
    name: 'Get-Item',
    supports: ['Path', 'LiteralPath', 'Force'],
    run(api, p) {
      const out = [];
      for (const r of inputPaths(api, p)) {
        for (const it of resolveOrError(api, r, { force: p.Force })) out.push(fsObject(it.node, it.path));
      }
      return out;
    },
  },
  {
    name: 'Test-Path',
    supports: ['Path', 'LiteralPath', 'PathType'],
    run(api, p) {
      const m = api.machine;
      const type = p.PathType ? String(p.PathType).toLowerCase() : 'any';
      const out = [];
      for (const r of inputPaths(api, p)) {
        const found = r.literal ? [getNode(m, fullPath(m, r.path))].filter(Boolean).map((node) => ({ node })) : resolvePaths(m, r.path, { force: true });
        const ok = found.some((it) => type === 'any' || (type === 'leaf' && it.node.type === 'file') || (type === 'container' && it.node.type === 'dir'));
        out.push(ok);
      }
      return out;
    },
  },
  {
    name: 'Join-Path',
    supports: ['Path', 'ChildPath', 'AdditionalChildPath'],
    run(api, p) {
      const children = [p.ChildPath, ...(p.AdditionalChildPath || [])].flat().filter((x) => x !== undefined);
      return (p.Path || []).map((base) => {
        let path = base;
        for (const c of children) path = path.replace(/[\\/]+$/, '') + '\\' + String(c).replace(/^[\\/]+/, '');
        return path;
      });
    },
  },
  {
    name: 'Add-Content',
    supports: ['Path', 'LiteralPath', 'Value'],
    run(api, p) {
      const m = api.machine;
      const values = p.Value !== undefined ? enumerate(p.Value) : (api.input || []);
      const lines = values.map(toStr);
      for (const path of [...(p.Path || []), ...(p.LiteralPath || [])]) {
        if (!api.shouldProcess(`Path: ${fullPath(m, path)}`, 'Add Content')) continue;
        writeFile(api, path, lines, { append: true });
      }
      return [];
    },
  },
  {
    name: 'Out-File',
    supports: ['FilePath', 'LiteralPath', 'Append', 'NoClobber', 'Encoding', 'Force'],
    run(api, p) {
      const m = api.machine;
      const path = p.FilePath ?? (p.LiteralPath || [])[0];
      if (path === undefined) throw new PSError(MSG.missingArgument('FilePath', 'System.String'), { command: 'Out-File', category: 'InvalidArgument' });
      const full = fullPath(m, path);
      if (!api.shouldProcess(canonicalPath(m, full), 'Output to File')) return [];
      if (p.NoClobber && !p.Append && getNode(m, full)) {
        api.writeError(new PSError(`The file '${canonicalPath(m, full)}' already exists.`, { category: 'ResourceExists', verify: true }));
        return [];
      }
      // Out-File writes what the console would have shown.
      const lines = api.shell.formatter.formatOutput(api.input || []).lines;
      writeFile(api, path, lines, { append: p.Append });
      return [];
    },
  },
  {
    name: 'Import-Csv',
    supports: ['Path', 'LiteralPath', 'Delimiter', 'Header'],
    run(api, p) {
      const delimiter = p.Delimiter ? toStr(p.Delimiter) : ',';
      const out = [];
      for (const r of inputPaths(api, p)) {
        for (const it of resolveOrError(api, r)) {
          if (it.node.type === 'dir') { api.writeError(new PSError(`Access to the path '${it.path}' is denied.`, { category: 'PermissionDenied', verify: true })); continue; }
          const rows = parseCsv(it.node.content || [], delimiter);
          const header = p.Header ? p.Header.map(toStr) : rows.shift();
          if (!header) continue;
          for (const row of rows) {
            const props = {};
            header.forEach((name, i) => { props[name] = row[i] ?? null; });
            out.push(psObject(CUSTOM, props));
          }
        }
      }
      return out;
    },
  },
  {
    name: 'Export-Csv',
    supports: ['Path', 'LiteralPath', 'InputObject', 'Delimiter', 'NoTypeInformation', 'Append', 'Force', 'NoClobber'],
    run(api, p) {
      const m = api.machine;
      const path = p.Path ?? (p.LiteralPath || [])[0];
      if (path === undefined) throw new PSError(MSG.missingArgument('Path', 'System.String'), { command: 'Export-Csv', category: 'InvalidArgument' });
      const objs = p.InputObject !== undefined ? enumerate(p.InputObject) : (api.input || []);
      if (!api.shouldProcess(canonicalPath(m, fullPath(m, path)), 'Export-Csv')) return [];
      const d = p.Delimiter ? toStr(p.Delimiter) : ',';
      const items = objs.filter((o) => o !== null && o !== undefined);
      if (items.length === 0) { writeFile(api, path, [], {}); return []; }
      const names = propsOf(items[0]).map(([k]) => k);
      const lines = [];
      if (!p.Append) lines.push(names.map(csvQuote).join(d));
      for (const o of items) {
        const map = new Map(propsOf(o).map(([k, v]) => [String(k).toLowerCase(), v]));
        lines.push(names.map((n) => csvQuote(map.get(n.toLowerCase()) ?? '')).join(d));
      }
      writeFile(api, path, lines, { append: p.Append });
      return [];
    },
  },
  {
    name: 'ConvertTo-Json',
    supports: ['InputObject', 'Depth', 'Compress', 'AsArray'],
    run(api, p) {
      const items = p.InputObject !== undefined ? [p.InputObject] : (api.input || []);
      // One object converts as itself; several become one array.
      const value = items.length === 1 && !p.AsArray ? items[0] : items;
      let warned = false;
      const depth = p.Depth ?? 2;
      const text = toJson(value, { depth, compress: !!p.Compress, warn: () => { warned = true; } });
      if (warned) api.writeHost(`WARNING: Resulting JSON is truncated as serialization has exceeded the set depth of ${depth}.`);
      return [text];
    },
  },
  {
    name: 'ConvertFrom-Json',
    supports: ['InputObject', 'AsHashtable'],
    run(api, p) {
      const inputs = p.InputObject !== undefined ? [p.InputObject] : (api.input || []);
      const text = inputs.map(toStr).join('\n');
      let parsed;
      try { parsed = JSON.parse(text); } catch (e) {
        throw new PSError(`This simulator could not read that JSON (${e.message}). Real PowerShell shows its own error text for bad JSON.`, { sim: true });
      }
      const v = fromJson(parsed, !!p.AsHashtable);
      const out = [];
      if (Array.isArray(v)) pushAll(out, v); else out.push(v);
      return out;
    },
  },
];
