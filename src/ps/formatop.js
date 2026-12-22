// The -f format operator, and the -is / -isnot / -as type tests.
// Checked in pwsh 7.7.1: "{0:N2}", "{0:P0}", "{0,-8}", "{{", .NET rounds exact halves to even ("{0:N0}" -f 2.5 is 2).

import { PSError } from './errors.js';
import { PSDouble, PSDate, PSHashtable, toStr, toNumber, roundHalfEven, formatDateCustom, isPSObject } from './values.js';
import { resolveType, castValue } from './convert.js';

/** x with `d` decimals, rounding exact halves to even like .NET does. */
function fixed(x, d) {
  const f = 10 ** d;
  const y = x * f;
  const r = Math.abs(y - Math.trunc(y)) === 0.5 ? 2 * roundHalfEven(y / 2) : Math.round(y);
  return (r / f).toFixed(d);
}
const group = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/, ',').replace(/(\d)(?=(\d{3})+(?!\d))/g, '$1,');
const withCommas = (s) => { const [i, f] = s.split('.'); return group(i.replace(/^-/, '')).replace(/^/, i.startsWith('-') ? '-' : '') + (f ? '.' + f : ''); };

function formatOne(v, fmt) {
  if (!fmt) return toStr(v);
  if (v instanceof PSDate) return formatDateCustom(v.d, fmt);
  const m = /^([NnFfPpDdXxEe])(\d*)$/.exec(fmt);
  const isNum = typeof v === 'number' || v instanceof PSDouble;
  if (m && isNum) {
    const n = toNumber(v);
    const d = m[2] === '' ? null : Number(m[2]);
    switch (m[1].toUpperCase()) {
      case 'N': return withCommas(fixed(n, d ?? 2));
      case 'F': return fixed(n, d ?? 2);
      case 'P': return withCommas(fixed(n * 100, d ?? 2)) + '%';
      case 'D': return String(Math.trunc(n)).replace(/^(-?)(\d+)$/, (_, s, ds) => s + ds.padStart(d ?? 0, '0'));
      case 'X': { const h = Math.trunc(n).toString(16); return (m[1] === 'x' ? h : h.toUpperCase()).padStart(d ?? 0, '0'); }
      default: break;
    }
  }
  return toStr(v);
}

/** "template" -f args */
export function formatOp(template, argsIn) {
  const args = Array.isArray(argsIn) ? argsIn : [argsIn];
  return toStr(template).replace(/\{\{|\}\}|\{(\d+)(?:,(-?\d+))?(?::([^}]*))?\}/g, (all, idx, width, fmt) => {
    if (all === '{{') return '{';
    if (all === '}}') return '}';
    const i = Number(idx);
    if (i >= args.length) throw new PSError('Error formatting a string: Index (zero based) must be greater than or equal to zero and less than the size of the argument list.', { category: 'InvalidOperation' });
    let s = formatOne(args[i], fmt);
    if (width) { const w = Number(width); s = w < 0 ? s.padEnd(-w) : s.padStart(w); }
    return s;
  });
}

/** Is value v of the type named by `typeName` ([int], [string], [datetime] ...)? */
export function isType(typeName, v) {
  const t = resolveType(typeName);
  if (!t) throw new PSError(`The type [${typeName}] is not supported in this simulator.`, { sim: true });
  if (t.isArray) return Array.isArray(v);
  switch (t.full) {
    case 'System.Int32': return typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 2147483647;
    case 'System.Int64': return typeof v === 'number' && Number.isInteger(v);
    case 'System.Double': return v instanceof PSDouble;
    case 'System.String': return typeof v === 'string';
    case 'System.Boolean': return typeof v === 'boolean';
    case 'System.DateTime': return v instanceof PSDate;
    case 'System.Object[]': return Array.isArray(v);
    case 'System.Collections.Hashtable': return v instanceof PSHashtable;
    case 'System.Management.Automation.PSCustomObject': return isPSObject(v);
    case 'System.Object': return v !== null && v !== undefined;
    default: return false;
  }
}

/** value -as [type]: the converted value, or $null when it cannot be converted. */
export function asType(typeName, v) {
  try { return castValue(typeName, v); } catch (e) { if (e instanceof PSError && e.sim) throw e; return null; }
}
