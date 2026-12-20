// Comparison and arithmetic operators.
//
// Key PowerShell rules implemented here:
// - Operators are case-INSENSITIVE by default (-eq, -like, -match).
//   The c-prefixed forms (-ceq, -clike, -cmatch) are case-sensitive.
// - The LEFT side decides the type: '10' -gt '9' compares strings (False),
//   10 -gt '9' converts '9' to a number (True).
// - If the left side is an array, -eq/-like/-match FILTER it:
//   1,2,3,2 -eq 2  returns 2,2
// - Enums compare by name with strings, but sort by their number.

import {
  PSDouble, PSEnum, PSDate, PSHashtable, isNumber, isDouble, toStr, toNumber, toBool, num, makeEnum,
} from './values.js';
import { PSError } from './errors.js';

// ---------- wildcards (-like, and cmdlet -Name parameters) ----------

const wildcardCache = new Map();

/** Convert a PowerShell wildcard (* ? [abc] [a-z]) to a RegExp. */
export function wildcardToRegExp(pattern, caseSensitive = false) {
  const key = pattern + (caseSensitive ? '|c' : '|i');
  if (wildcardCache.has(key)) return wildcardCache.get(key);
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '*') re += '.*';
    else if (ch === '?') re += '.';
    else if (ch === '[') {
      const end = pattern.indexOf(']', i + 1);
      if (end > i) { re += '[' + pattern.slice(i + 1, end).replace(/\\/g, '\\\\') + ']'; i = end; }
      else re += '\\[';
    } else if (ch === '`' && i + 1 < pattern.length) { re += escapeRe(pattern[++i]); }
    else re += escapeRe(ch);
  }
  const rx = new RegExp('^' + re + '$', caseSensitive ? 's' : 'is');
  wildcardCache.set(key, rx);
  return rx;
}
const escapeRe = (c) => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

export const hasWildcard = (s) => /[*?[]/.test(s);
export const wildcardMatch = (text, pattern, cs = false) => wildcardToRegExp(pattern, cs).test(text);

// ---------- equality and ordering of two scalars ----------

function isScalarString(v) { return typeof v === 'string'; }

/** -eq for two scalars, following "left side decides the type". */
export function scalarEquals(a, b, cs = false) {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (b === null || b === undefined) return false;
  if (isScalarString(a)) {
    const sb = toStr(b);
    return cs ? a === sb : a.localeCompare(sb, 'en', { sensitivity: 'accent' }) === 0 && a.toLowerCase() === sb.toLowerCase();
  }
  if (a instanceof PSEnum) {
    if (b instanceof PSEnum) return a.value === b.value;
    if (typeof b === 'string') {
      const e = makeEnum(a.typeName, b);
      // golden: vf-enum-eq. -eq with a name that is not in the enum is
      // simply False (no error); ordering operators do raise an error.
      if (!e) return false;
      return e.value === a.value;
    }
    return a.value === toNumber(b);
  }
  if (isNumber(a)) {
    const nb = toNumber(b);
    return !Number.isNaN(nb) && a.valueOf() === nb;
  }
  if (typeof a === 'boolean') return a === toBool(b);
  if (a instanceof PSDate) return b instanceof PSDate && a.valueOf() === b.valueOf();
  return a === b; // objects: same object
}

function enumNames(typeName) {
  const e = makeEnum(typeName, 'x'); // null; names come from a tiny table below
  return e ? '' : ENUM_NAME_LIST[typeName] || '';
}
const ENUM_NAME_LIST = {
  'System.ServiceProcess.ServiceControllerStatus': 'Stopped, StartPending, StopPending, Running, ContinuePending, PausePending, Paused',
  'System.ServiceProcess.ServiceStartMode': 'Boot, System, Automatic, Manual, Disabled',
};

/**
 * Ordering for -lt/-gt and Sort-Object. Returns <0, 0, >0.
 * Strings compare case-insensitively using culture rules.
 */
export function scalarCompare(a, b, cs = false) {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : -1;
  if (b === null || b === undefined) return 1;
  if (isScalarString(a)) {
    const sb = toStr(b);
    return cs ? a.localeCompare(sb, 'en', { sensitivity: 'case', caseFirst: 'lower' })
      : a.localeCompare(sb, 'en', { sensitivity: 'base' });
  }
  if (a instanceof PSEnum) {
    const bv = b instanceof PSEnum ? b.value : typeof b === 'string' ? makeEnum(a.typeName, b)?.value ?? NaN : toNumber(b);
    // golden: vf-enum-gt (the message format; Windows shows the full type name)
    if (Number.isNaN(bv)) throw new PSError(`Cannot convert value "${toStr(b)}" to type "${a.typeName}". Error: "Unable to match the identifier name ${toStr(b)} to a valid enumerator name. Specify one of the following enumerator names and try again:\n${enumNames(a.typeName)}"`, { category: 'InvalidArgument', reason: 'InvalidArgument' });
    return Math.sign(a.value - bv);
  }
  if (isNumber(a) || typeof a === 'boolean') {
    const nb = toNumber(b);
    // golden: vf-compare-int
    if (Number.isNaN(nb)) throw new PSError(`Cannot convert value "${toStr(b)}" to type "System.Int32". Error: "The input string '${toStr(b)}' was not in a correct format."`, { category: 'InvalidArgument', reason: 'InvalidArgument' });
    return Math.sign(toNumber(a) - nb);
  }
  if (a instanceof PSDate && b instanceof PSDate) return Math.sign(a.valueOf() - b.valueOf());
  return toStr(a).localeCompare(toStr(b), 'en', { sensitivity: 'base' });
}

// ---------- binary operators ----------

/** Apply a comparison operator; handles the "array on the left filters" rule. */
export function compareOp(op, left, right, ctx) {
  // -ceq / -ieq: a "c" or "i" prefix only counts in front of a real operator
  // (so -contains is not "case-sensitive -ontains").
  const pre = /^-([ci])(eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin)$/i.exec(op);
  const cs = !!pre && pre[1].toLowerCase() === 'c';
  const base = pre ? '-' + pre[2].toLowerCase() : op.toLowerCase();
  const neg = base.startsWith('-not');

  if (['-contains', '-notcontains'].includes(base)) {
    const list = Array.isArray(left) ? left : [left];
    const found = list.some((x) => scalarEquals(x, right, cs));
    return base === '-contains' ? found : !found;
  }
  if (['-in', '-notin'].includes(base)) {
    const list = Array.isArray(right) ? right : [right];
    const found = list.some((x) => scalarEquals(x, left, cs));
    return base === '-in' ? found : !found;
  }

  const test = (x) => {
    switch (base) {
      case '-eq': return scalarEquals(x, right, cs);
      case '-ne': return !scalarEquals(x, right, cs);
      case '-gt': return scalarCompare(x, right, cs) > 0;
      case '-ge': return scalarCompare(x, right, cs) >= 0;
      case '-lt': return scalarCompare(x, right, cs) < 0;
      case '-le': return scalarCompare(x, right, cs) <= 0;
      case '-like': case '-notlike': return wildcardMatch(toStr(x), toStr(right), cs) !== neg;
      case '-match': case '-notmatch': return regexMatch(x, right, cs, ctx) !== neg;
      default: throw new PSError(`The operator '${op}' is not supported in this simulator.`, { sim: true });
    }
  };
  if (Array.isArray(left)) {
    // Arrays on the left FILTER instead of returning True/False.
    if (base === '-match' || base === '-notmatch') return left.filter((x) => regexMatch(x, right, cs, null) !== neg);
    return left.filter(test);
  }
  return test(left);
}

/**
 * The .NET wording for the most common broken patterns (golden: vf-regex,
 * vf-regex-paren, vf-regex-star; others checked with pwsh 7.7.1 on Linux).
 * Anything else gets a shorter message that is marked verify.
 */
export function regexError(p) {
  const bad = (offset, why) => new PSError(`Invalid pattern '${p}' at offset ${offset}. ${why}`, { category: 'InvalidOperation', reason: 'OperationStopped' });
  if (/^[*+?]/.test(p)) return bad(1, `Quantifier '${p[0]}' following nothing.`);
  if (/(^|[^\\])(\\\\)*\\$/.test(p)) return bad(p.length, 'Illegal \\ at end of pattern.');
  let depth = 0;
  let inSet = false;
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === '\\') { i++; continue; }
    if (inSet) { if (ch === ']') inSet = false; continue; }
    if (ch === '[') inSet = true;
    else if (ch === '(') depth++;
    else if (ch === ')') { depth--; if (depth < 0) return bad(i + 1, "Too many )'s."); }
  }
  if (inSet) return bad(p.length, 'Unterminated [] set.');
  if (depth > 0) return bad(p.length, "Not enough )'s.");
  return new PSError(`Invalid pattern '${p}'.`, { category: 'InvalidOperation', reason: 'OperationStopped', verify: true });
}

function regexMatch(x, pattern, cs, ctx) {
  let rx;
  try {
    rx = new RegExp(dotNetRegexToJs(toStr(pattern)), cs ? '' : 'i');
  } catch {
    throw regexError(toStr(pattern));
  }
  const m = rx.exec(toStr(x));
  if (m && ctx) {
    // $Matches: index 0 is the whole match, then the groups.
    // Real PowerShell lists the number keys from the highest to 0 (a .NET Hashtable
    // enumerates small integer keys in that order; checked in pwsh 7.7.1).
    const table = new PSHashtable();
    for (let i = m.length - 1; i >= 0; i--) if (m[i] !== undefined) table.set(i, m[i]);
    if (m.groups) for (const [k, v] of Object.entries(m.groups)) if (v !== undefined) table.set(k, v);
    ctx.setVar('Matches', table);
  }
  return !!m;
}

/** .NET and JS regex syntax are close; translate the common differences. */
export function dotNetRegexToJs(p) {
  return p.replace(/\(\?<([A-Za-z_]\w*)>/g, '(?<$1>'); // named groups are the same; kept for clarity
}

// ---------- arithmetic ----------

export function arith(op, a, b) {
  if (op === '+') {
    if (Array.isArray(a)) return a.concat(Array.isArray(b) ? b : [b]);
    if (typeof a === 'string') return a + toStr(b);
    if (a === null || a === undefined) return b;
  }
  if (op === '*' && typeof a === 'string') return a.repeat(Math.max(0, toNumber(b)));
  if (op === '*' && Array.isArray(a)) return Array.from({ length: Math.max(0, toNumber(b)) }, () => a).flat();
  const x = toNumber(a);
  const y = toNumber(b);
  if (Number.isNaN(x) || Number.isNaN(y)) {
    const bad = Number.isNaN(y) ? b : a;
    // golden: vf-arith
    throw new PSError(`Cannot convert value "${toStr(bad)}" to type "System.Int32". Error: "The input string '${toStr(bad)}' was not in a correct format."`, { category: 'InvalidArgument', reason: 'InvalidArgument' });
  }
  const dbl = isDouble(a) || isDouble(b);
  switch (op) {
    case '+': return num(x + y, dbl);
    case '-': return num(x - y, dbl);
    case '*': return num(x * y, dbl);
    case '/':
      if (y === 0) throw new PSError('Attempted to divide by zero.', { category: 'NotSpecified', reason: 'RuntimeException' }) // pwsh 7.7.1;
      return num(x / y, dbl);
    case '%': return num(x % y, dbl);
    default: throw new PSError(`Operator ${op} is not supported.`, { sim: true });
  }
}

export { PSDouble };
