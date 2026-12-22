// Get-Alias, Get-Verb, Split-Path, Tee-Object, Write-Warning, Write-Verbose.
// Output shapes checked in pwsh 7.7.1 (golden g-getalias, g-getverb, g-splitpath, g-tee-var ...).
// Split-Path works on Windows-style paths, as in the practice machine.

import { PSError } from '../errors.js';
import { psObject, toStr, enumerate } from '../values.js';
import { wildcardMatch } from '../compare.js';
import VERBS from './verbs.js';

const ALIAS_TYPES = ['System.Management.Automation.AliasInfo', 'System.Management.Automation.CommandInfo', 'System.Object'];
const VERB_TYPES = ['System.Management.Automation.VerbInfo', 'System.Object'];
const names = (v) => (v === undefined ? [] : enumerate(v).map(toStr));

const sep = /[\\/]/;
const qualifierOf = (p) => (/^[A-Za-z]:/.test(p) ? p.slice(0, 2) : '');
function leafOf(p) { const t = p.replace(/[\\/]+$/, ''); return t.split(sep).pop(); }
function parentOf(p) {
  const t = p.replace(/[\\/]+$/, '');
  const i = Math.max(t.lastIndexOf('\\'), t.lastIndexOf('/'));
  if (i < 0) return '';
  const head = t.slice(0, i);
  return /^[A-Za-z]:$/.test(head) ? head + '\\' : head;
}
const splitExt = (leaf) => { const i = leaf.lastIndexOf('.'); return i > 0 ? [leaf.slice(0, i), leaf.slice(i)] : [leaf, '']; };

export default [
  {
    name: 'Get-Alias',
    supports: ['Name', 'Exclude', 'Scope', 'Definition'],
    run(api, p) {
      const all = api.shell.aliasList();
      const info = ([a, target]) => psObject(ALIAS_TYPES, {
        CommandType: 'Alias', Name: a, DisplayName: `${a} -> ${target}`, Version: '', Source: '',
        Definition: target, ReferencedCommand: target, Verb: '', Noun: '', ModuleName: '',
      }, { ToString() { return this.Name; } });
      const sorted = (list) => list.slice().sort((x, y) => x[0].toLowerCase().localeCompare(y[0].toLowerCase()));
      const missing = (what, n) => api.writeError(new PSError(`This command cannot find a matching alias because an alias with the ${what} '${n}' does not exist.`, { category: 'ObjectNotFound' }));
      let list = all;
      const out = [];
      if (p.Definition) {
        for (const d of names(p.Definition)) {
          const m = all.filter(([, t]) => wildcardMatch(t, d));
          if (!m.length) missing('definition', d); else out.push(...sorted(m));
        }
        return out.map(info);
      }
      if (p.Name) {
        for (const n of names(p.Name)) {
          const m = all.filter(([a]) => wildcardMatch(a, n));
          if (!m.length && !/[*?\[]/.test(n)) missing('name', n); else out.push(...sorted(m));
        }
        list = out;
      } else list = sorted(all);
      const ex = names(p.Exclude);
      return list.filter(([a]) => !ex.some((e) => wildcardMatch(a, e))).map(info);
    },
  },
  {
    name: 'Get-Verb',
    supports: ['Verb', 'Group'],
    run(api, p) {
      const v = names(p.Verb); const g = names(p.Group);
      return VERBS
        .filter(([verb, , group]) => (!v.length || v.some((x) => wildcardMatch(verb, x))) && (!g.length || g.some((x) => wildcardMatch(group, x))))
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([Verb, AliasPrefix, Group, Description]) => psObject(VERB_TYPES, { Verb, AliasPrefix, Group, Description }));
    },
  },
  {
    name: 'Split-Path',
    supports: ['Path', 'Parent', 'Leaf', 'LeafBase', 'Extension', 'Qualifier', 'NoQualifier', 'IsAbsolute', 'Resolve'],
    run(api, p) {
      const paths = p.Path !== undefined ? names(p.Path) : (api.input || []).map(toStr);
      return paths.map((path) => {
        if (p.IsAbsolute) return /^[A-Za-z]:[\\/]|^[\\/]{2}/.test(path);
        if (p.Qualifier) return qualifierOf(path);
        if (p.NoQualifier) return path.slice(qualifierOf(path).length);
        if (p.Extension) return splitExt(leafOf(path))[1];
        if (p.LeafBase) return splitExt(leafOf(path))[0];
        if (p.Leaf) return leafOf(path);
        return parentOf(path);
      });
    },
  },
  {
    name: 'Tee-Object',
    supports: ['FilePath', 'InputObject', 'Variable', 'Append', 'LiteralPath'],
    run(api, p) {
      const items = api.input || (p.InputObject !== undefined ? [p.InputObject] : []);
      if (p.Variable) api.evaluator.setVar(toStr(p.Variable), items.length === 1 ? items[0] : items);
      const file = p.FilePath ?? p.LiteralPath;
      if (file !== undefined) api.shell.cmdlets.get('out-file').run({ ...api, input: items }, { FilePath: toStr(file), Append: !!p.Append });
      return items;
    },
  },
  {
    name: 'Write-Warning',
    supports: ['Message'],
    run(api, p) { api.writeHost('WARNING: ' + toStr(p.Message)); return []; },
  },
  {
    name: 'Write-Verbose',
    supports: ['Message'],
    // Prints only when asked for with -Verbose (or $VerbosePreference = 'Continue').
    run(api, p) { if (api.verbose) api.writeHost('VERBOSE: ' + toStr(p.Message)); return []; },
  },
];
