// Pipeline cmdlets: Where-Object, Select-Object, Sort-Object, Measure-Object,
// ForEach-Object, Group-Object.

import { PSError } from '../errors.js';
import { pushAll } from '../util.js';
import {
  psObject, TYPES, PSHashtable, ScriptBlock, PSDouble, isPSObject, toStr, toBool, toNumber, enumerate, num, typeNamesOf,
  isNumber,
} from '../values.js';
import { compareOp, scalarCompare, scalarEquals, wildcardMatch, hasWildcard } from '../compare.js';
import { getProp } from '../format.js';
import { collapse } from '../evaluator.js';
import { netSort } from '../netsort.js';

// Where-Object's operator switches (-EQ, -Like ...) map to these operators.
const WHERE_OPS = {
  EQ: '-eq', NE: '-ne', GT: '-gt', GE: '-ge', LT: '-lt', LE: '-le', Like: '-like', NotLike: '-notlike',
  Match: '-match', NotMatch: '-notmatch', Contains: '-contains', NotContains: '-notcontains', In: '-in', NotIn: '-notin',
  CEQ: '-ceq', CNE: '-cne', CGT: '-cgt', CGE: '-cge', CLT: '-clt', CLE: '-cle', CLike: '-clike', CNotLike: '-cnotlike',
  CMatch: '-cmatch', CNotMatch: '-cnotmatch', CContains: '-ccontains', CNotContains: '-cnotcontains', CIn: '-cin', CNotIn: '-cnotin',
};

/** Read a property (or evaluate a calculated property) from an object. */
function readProp(api, obj, spec) {
  if (spec instanceof ScriptBlock) return collapse(api.invoke(spec, obj));
  if (spec instanceof PSHashtable) {
    const e = spec.get('Expression') ?? spec.get('e');
    return e instanceof ScriptBlock ? collapse(api.invoke(e, obj)) : getProp(obj, toStr(e)) ?? null;
  }
  if (!isPSObject(obj)) return api.evaluator.getMember(obj, toStr(spec));
  const v = getProp(obj, toStr(spec));
  return v === undefined ? null : v;
}

/** Expand property names: wildcards like * and N* match existing names. */
function expandNames(obj, specs) {
  const out = [];
  for (const s of specs) {
    if (typeof s === 'string' && hasWildcard(s)) {
      for (const k of isPSObject(obj) ? Object.keys(obj) : []) if (wildcardMatch(k, s) && !out.includes(k)) out.push(k);
    } else out.push(s);
  }
  return out;
}

function hashLabel(h) {
  return toStr(h.get('Name') ?? h.get('n') ?? h.get('Label') ?? h.get('l') ?? toStr(h.get('Expression') ?? h.get('e')));
}

export default [
  {
    name: 'Out-Null',
    supports: ['InputObject'],
    // Throws away everything sent to it. Errors and Write-Host still show,
    // because they travel on other streams (checked in pwsh 7.7.1).
    run() { return []; },
  },
  {
    name: 'Where-Object',
    supports: ['FilterScript', 'Property', 'Value', 'InputObject', ...Object.keys(WHERE_OPS), 'Not'],
    run(api, p) {
      const items = api.input || (p.InputObject !== undefined ? [p.InputObject] : []);
      if (p.FilterScript) return items.filter((x) => toBool(collapse(api.invoke(p.FilterScript, x))));
      if (!p.Property) throw new PSError('Where-Object needs a script block or a property name.', { sim: true });
      const opName = Object.keys(WHERE_OPS).find((k) => p[k] === true);
      if (!opName) {
        // "Where-Object Status" alone keeps objects whose property is truthy.
        return items.filter((x) => toBool(readProp(api, x, p.Property)) !== !!p.Not);
      }
      const op = WHERE_OPS[opName];
      return items.filter((x) => {
        const v = readProp(api, x, p.Property);
        return toBool(compareOp(op, v, p.Value, null));
      });
    },
  },
  {
    name: 'Select-Object',
    supports: ['Property', 'ExcludeProperty', 'ExpandProperty', 'First', 'Last', 'Skip', 'Unique', 'InputObject'],
    run(api, p) {
      let items = api.input || (p.InputObject !== undefined ? enumerate(p.InputObject) : []);
      if (p.Unique) items = items.filter((x, i) => items.findIndex((y) => toStr(y) === toStr(x)) === i);
      if (p.Skip) items = items.slice(p.Skip);
      if (p.First !== undefined || p.Last !== undefined) {
        const first = p.First !== undefined ? items.slice(0, Math.max(0, p.First)) : [];
        const last = p.Last !== undefined ? (p.Last > 0 ? items.slice(-p.Last) : []) : [];
        items = p.First !== undefined && p.Last !== undefined ? [...first, ...last] : p.First !== undefined ? first : last;
      }
      if (p.ExpandProperty) {
        const out = [];
        for (const x of items) {
          const v = readProp(api, x, p.ExpandProperty);
          if (v === null && isPSObject(x) && getProp(x, p.ExpandProperty) === undefined) {
            api.writeError(new PSError(`Property "${p.ExpandProperty}" cannot be found.`, { category: 'InvalidArgument' }));
            continue;
          }
          pushAll(out, enumerate(v));
        }
        return out;
      }
      if (!p.Property) return items;
      return items.map((x) => {
        const names = expandNames(x, enumerate(p.Property));
        const props = {};
        for (const spec of names) {
          const label = spec instanceof PSHashtable ? hashLabel(spec) : toStr(spec);
          if (p.ExcludeProperty && p.ExcludeProperty.some((e) => wildcardMatch(label, e))) continue;
          props[label] = readProp(api, x, spec);
        }
        // Selected objects are new custom objects: "Selected.<original type>".
        const orig = typeNamesOf(x)[0] || 'System.Object';
        return psObject([`Selected.${orig}`, 'System.Management.Automation.PSCustomObject', 'System.Object'], props);
      });
    },
  },
  {
    name: 'Sort-Object',
    supports: ['Property', 'Descending', 'Unique', 'CaseSensitive', 'Top', 'Bottom', 'Stable', 'InputObject'],
    run(api, p) {
      const items = (api.input || []).slice();
      const specs = p.Property ? enumerate(p.Property) : [null];
      const keys = items.map((x) => specs.map((s) => {
        if (s === null) return x;
        return readProp(api, x, s instanceof PSHashtable || s instanceof ScriptBlock ? s : toStr(s));
      }));
      const desc = specs.map((s) => {
        if (s instanceof PSHashtable && s.has('Descending')) return toBool(s.get('Descending'));
        if (s instanceof PSHashtable && s.has('Ascending')) return !toBool(s.get('Ascending'));
        return !!p.Descending;
      });
      const idx = items.map((_, i) => i);
      const byKeys = (a, b) => {
        for (let k = 0; k < specs.length; k++) {
          let c = scalarCompare(keys[a][k], keys[b][k], !!p.CaseSensitive);
          if (desc[k]) c = -c;
          if (c !== 0) return c;
        }
        return 0;
      };
      // Like PowerShell 7: -Stable, -Top and -Bottom keep equal items in their
      // original order; a plain sort uses .NET's unstable sort (see netsort.js).
      if (p.Stable || p.Top !== undefined || p.Bottom !== undefined) idx.sort((a, b) => byKeys(a, b) || a - b);
      else netSort(idx, byKeys);
      let out = idx.map((i) => items[i]);
      if (p.Unique) {
        out = out.filter((x, i) => i === 0 || specs.some((s, k) => !scalarEquals(keys[idx[i]][k], keys[idx[i - 1]][k], !!p.CaseSensitive)));
      }
      if (p.Top !== undefined) out = out.slice(0, p.Top);
      if (p.Bottom !== undefined) out = out.slice(-p.Bottom);
      return out;
    },
  },
  {
    name: 'Measure-Object',
    supports: ['Property', 'Sum', 'Average', 'Maximum', 'Minimum', 'StandardDeviation', 'AllStats', 'Line', 'Word', 'Character', 'InputObject'],
    run(api, p) {
      const items = (api.input || []).filter((x) => x !== null && x !== undefined);
      if (p.Line || p.Word || p.Character) {
        const text = items.map(toStr);
        return [psObject(['Microsoft.PowerShell.Commands.TextMeasureInfo', 'Microsoft.PowerShell.Commands.MeasureInfo', 'System.Object'], {
          Lines: p.Line ? text.reduce((n, t) => n + t.split('\n').length, 0) : null,
          Words: p.Word ? text.reduce((n, t) => n + (t.trim() ? t.trim().split(/\s+/).length : 0), 0) : null,
          Characters: p.Character ? text.reduce((n, t) => n + t.length, 0) : null,
          Property: null,
        })];
      }
      const props = p.Property ? enumerate(p.Property) : [null];
      const all = p.AllStats;
      return props.map((prop) => {
        const values = [];
        for (const x of items) {
          const v = prop === null ? x : readProp(api, x, prop);
          if (prop !== null && isPSObject(x) && getProp(x, toStr(prop)) === undefined) continue;
          values.push(v);
        }
        if (prop !== null && values.length === 0 && items.length > 0) {
          api.writeError(new PSError(`The property "${toStr(prop)}" cannot be found in the input for any objects.`, { category: 'InvalidArgument' }));
        }
        const nums = values.map(toNumber);
        const want = (k) => all || p[k];
        // golden: vf-measure, vf-measure-mixed. One (non-terminating) error per
        // value that is not a number; the result still comes out, with the
        // numeric statistics left empty.
        let nonNumeric = false;
        if ((want('Sum') || want('Average') || want('StandardDeviation')) && nums.some(Number.isNaN)) {
          nonNumeric = true;
          values.forEach((v, i) => {
            if (Number.isNaN(nums[i])) api.writeError(new PSError(`Input object "${toStr(v)}" is not numeric.`, { category: 'InvalidType' }));
          });
        }
        const sum = nums.reduce((a, b) => a + b, 0);
        const avg = nums.length ? sum / nums.length : null;
        const ext = (cmp) => {
          if (!values.length) return null;
          let best = values[0];
          for (const v of values) if (scalarCompare(v, best) * cmp > 0) best = v;
          return isNumber(best) ? new PSDouble(Number(best)) : best;
        };
        let sd = null;
        if (want('StandardDeviation') && nums.length > 1) {
          sd = Math.sqrt(nums.reduce((a, b) => a + (b - avg) ** 2, 0) / (nums.length - 1));
        }
        return psObject(['Microsoft.PowerShell.Commands.GenericMeasureInfo', 'Microsoft.PowerShell.Commands.MeasureInfo', 'System.Object'], {
          Count: values.length,
          Average: want('Average') && avg !== null && !nonNumeric ? new PSDouble(avg) : null,
          Sum: want('Sum') && !nonNumeric ? new PSDouble(sum) : null,
          Maximum: want('Maximum') ? ext(1) : null,
          Minimum: want('Minimum') ? ext(-1) : null,
          StandardDeviation: sd === null || nonNumeric ? null : new PSDouble(sd),
          Property: prop === null ? null : toStr(prop instanceof PSHashtable ? hashLabel(prop) : prop),
        });
      });
    },
  },
  {
    name: 'ForEach-Object',
    supports: ['Process', 'Begin', 'End', 'MemberName', 'ArgumentList', 'InputObject'],
    run(api, p) {
      const items = api.input || (p.InputObject !== undefined ? [p.InputObject] : []);
      const out = [];
      if (p.Begin) pushAll(out, api.invoke(p.Begin, null));
      if (p.MemberName) {
        for (const x of items) {
          const args = p.ArgumentList ? enumerate(p.ArgumentList) : null;
          const v = args ? api.evaluator.callMethod(x, p.MemberName, args) : api.evaluator.getMember(x, p.MemberName);
          pushAll(out, enumerate(v));
        }
      } else if (p.Process) {
        for (const x of items) for (const sb of p.Process) pushAll(out, api.invoke(sb, x));
      }
      if (p.End) pushAll(out, api.invoke(p.End, null));
      return out;
    },
  },
  {
    name: 'Group-Object',
    supports: ['Property', 'NoElement', 'CaseSensitive', 'InputObject'],
    run(api, p) {
      const items = api.input || [];
      const specs = p.Property ? enumerate(p.Property) : [null];
      const groups = [];
      for (const x of items) {
        const vals = specs.map((s) => (s === null ? x : readProp(api, x, s instanceof PSHashtable ? s : toStr(s))));
        let g = groups.find((gr) => gr.vals.every((v, i) => (p.CaseSensitive ? toStr(v) === toStr(vals[i]) : scalarEquals(v, vals[i]) || toStr(v).toLowerCase() === toStr(vals[i]).toLowerCase())));
        if (!g) { g = { vals, items: [] }; groups.push(g); }
        g.items.push(x);
      }
      // PowerShell 7 sorts the groups by their key (verified: Stopped before Running).
      groups.sort((a, b) => {
        for (let i = 0; i < specs.length; i++) {
          const c = scalarCompare(a.vals[i], b.vals[i], !!p.CaseSensitive);
          if (c !== 0) return c;
        }
        return 0;
      });
      return groups.map((g) => {
        const props = { Count: g.items.length, Name: g.vals.map(toStr).join(', ') };
        if (!p.NoElement) props.Group = g.items;
        props.Values = g.vals;
        return psObject([p.NoElement ? 'Microsoft.PowerShell.Commands.GroupInfoNoElement' : 'Microsoft.PowerShell.Commands.GroupInfo', 'Microsoft.PowerShell.Commands.GroupInfo', 'System.Object'], props);
      });
    },
  },
];

export { num, TYPES };
