// Type conversion: [int]$x, [string]5, and typed function parameters.
//
// Messages follow real PowerShell 7 (golden: vf-arith, b06-typed-err).

import { PSError } from './errors.js';
import {
  PSDouble, PSHashtable, toStr, toNumber, toBool, psObject, roundHalfEven, parseDate, PSDate,
} from './values.js';

const INT_RANGE = { 'System.Int32': [-2147483648, 2147483647], 'System.Int64': [-9223372036854775808, 9223372036854775807] };

const NAMES = {
  int: 'System.Int32', int32: 'System.Int32', long: 'System.Int64', int64: 'System.Int64',
  double: 'System.Double', float: 'System.Double', single: 'System.Double', decimal: 'System.Double',
  string: 'System.String', bool: 'System.Boolean', boolean: 'System.Boolean',
  datetime: 'System.DateTime', array: 'System.Object[]', object: 'System.Object',
  hashtable: 'System.Collections.Hashtable', pscustomobject: 'System.Management.Automation.PSCustomObject',
  switch: 'System.Management.Automation.SwitchParameter',
};

/** "int" -> { full: 'System.Int32', isArray: false } ; "string[]" -> isArray true. */
export function resolveType(text) {
  let t = String(text).trim().toLowerCase().replace(/^system\./, '');
  const isArray = t.endsWith('[]');
  if (isArray) t = t.slice(0, -2);
  const full = NAMES[t];
  return full ? { full, isArray } : null;
}

/** Convert a value to a type, or throw the PowerShell conversion error. */
export function castValue(typeText, value) {
  const type = resolveType(typeText);
  if (!type) {
    throw new PSError(`The type [${typeText}] is not supported in this simulator.`, { sim: true });
  }
  if (type.isArray) {
    const items = value === null || value === undefined ? [] : Array.isArray(value) ? value : [value];
    return items.map((x) => convertOne(type.full, x));
  }
  return convertOne(type.full, value);
}

function convertOne(full, v) {
  const fail = (why) => new PSError(
    `Cannot convert value "${toStr(v)}" to type "${full}". Error: "${why ?? `The input string '${toStr(v)}' was not in a correct format.`}"`,
    { category: 'InvalidArgument', reason: 'InvalidArgument' });
  switch (full) {
    case 'System.Int32': case 'System.Int64': {
      if (v === null || v === undefined) return 0;
      const n = toNumber(v);
      if (Number.isNaN(n)) throw fail();
      const r = roundHalfEven(n);
      const [lo, hi] = INT_RANGE[full];
      if (r < lo || r > hi) throw fail(`Value was either too large or too small for an ${full === 'System.Int32' ? 'Int32' : 'Int64'}.`);
      return r;
    }
    case 'System.Double': {
      if (v === null || v === undefined) return new PSDouble(0);
      const n = toNumber(v);
      if (Number.isNaN(n)) throw fail();
      return new PSDouble(n);
    }
    case 'System.String': return toStr(v);
    case 'System.Boolean': return toBool(v);
    case 'System.DateTime': {
      if (v instanceof PSDate) return v;
      const d = parseDate(toStr(v));
      if (!d) throw fail(`String '${toStr(v)}' was not recognized as a valid DateTime.`);
      return new PSDate(d);
    }
    case 'System.Management.Automation.SwitchParameter': return toBool(v);
    case 'System.Collections.Hashtable': return v;
    case 'System.Management.Automation.PSCustomObject': {
      if (!(v instanceof PSHashtable)) return v;
      const props = {};
      for (const [k, val] of v.entries()) props[k] = val;
      return psObject(['System.Management.Automation.PSCustomObject', 'System.Object'], props);
    }
    default: return v;
  }
}
