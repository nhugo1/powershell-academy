// Static .NET members: [Math]::Round(2.567, 1), [string]::IsNullOrEmpty($x), [System.IO.File]::Exists($p) ...
// A small, checked set. Anything else says so instead of guessing.
// Checked in pwsh 7.7.1: golden g-dotnet (Round, Max, IsNullOrEmpty, Parse, GetExtension).

import { PSError } from './errors.js';
import { PSDouble, PSDate, toStr, toNumber, toBool, enumerate, roundHalfEven } from './values.js';
import { fullPath, getNode } from './machine.js';
import { castValue } from './convert.js';

const num = (v) => toNumber(v);
const dbl = (x) => (Number.isInteger(x) ? x : new PSDouble(x));
const isDouble = (v) => v instanceof PSDouble;

function mathRound(x, d = 0) {
  const n = num(x);
  const f = 10 ** d;
  const y = n * f;
  const r = Math.abs(y - Math.trunc(y)) === 0.5 ? 2 * roundHalfEven(y / 2) : Math.round(y);
  const out = r / f;
  return isDouble(x) || !Number.isInteger(n) || d > 0 ? new PSDouble(out) : out;
}

const leaf = (p) => toStr(p).split(/[\\/]/).pop();
const ext = (p) => { const l = leaf(p); const i = l.lastIndexOf('.'); return i > 0 || (i === 0 && l.length > 1) ? l.slice(i) : ''; };

const TABLE = {
  math: {
    Round: (a) => mathRound(a[0], a[1] === undefined ? 0 : num(a[1])),
    Max: (a) => (num(a[0]) >= num(a[1]) ? a[0] : a[1]),
    Min: (a) => (num(a[0]) <= num(a[1]) ? a[0] : a[1]),
    Floor: (a) => (isDouble(a[0]) ? new PSDouble(Math.floor(num(a[0]))) : Math.floor(num(a[0]))),
    Ceiling: (a) => (isDouble(a[0]) ? new PSDouble(Math.ceil(num(a[0]))) : Math.ceil(num(a[0]))),
    Abs: (a) => (isDouble(a[0]) ? new PSDouble(Math.abs(num(a[0]))) : Math.abs(num(a[0]))),
    Pow: (a) => new PSDouble(num(a[0]) ** num(a[1])),
    Sqrt: (a) => new PSDouble(Math.sqrt(num(a[0]))),
    PI: () => new PSDouble(Math.PI),
  },
  string: {
    IsNullOrEmpty: (a) => a[0] === null || a[0] === undefined || toStr(a[0]) === '',
    IsNullOrWhiteSpace: (a) => a[0] === null || a[0] === undefined || toStr(a[0]).trim() === '',
    Join: (a) => enumerate(a[1] === undefined ? [] : Array.isArray(a[1]) ? a[1] : a.slice(1)).map(toStr).join(toStr(a[0])),
    Empty: () => '',
  },
  int: { Parse: (a) => castValue('int', toStr(a[0]).trim()), MaxValue: () => 2147483647, MinValue: () => -2147483648 },
  datetime: {
    Today: (_a, ctx) => new PSDate(new Date(ctx.now().getFullYear(), ctx.now().getMonth(), ctx.now().getDate())),
    Now: (_a, ctx) => new PSDate(ctx.now()),
  },
  environment: {
    MachineName: (_a, ctx) => ctx.machine.name || 'DESKTOP-LAB01',
    UserName: () => 'tech',
    NewLine: () => '\r\n',
  },
  file: {
    Exists: (a, ctx) => { const n = getNode(ctx.machine, fullPath(ctx.machine, toStr(a[0]))); return !!n && n.type === 'file'; },
  },
  directory: {
    Exists: (a, ctx) => { const n = getNode(ctx.machine, fullPath(ctx.machine, toStr(a[0]))); return !!n && n.type === 'dir'; },
  },
  path: {
    GetExtension: (a) => ext(a[0]),
    GetFileName: (a) => leaf(a[0]),
    GetFileNameWithoutExtension: (a) => { const l = leaf(a[0]); const e = ext(a[0]); return e ? l.slice(0, -e.length) : l; },
    GetDirectoryName: (a) => { const s = toStr(a[0]); const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/')); return i < 0 ? '' : s.slice(0, i); },
    Combine: (a) => a.map(toStr).reduce((x, y) => (/^[A-Za-z]:|^[\\/]/.test(y) ? y : x === '' ? y : x.replace(/[\\/]$/, '') + '\\' + y)),
  },
};
const ALIAS = { 'system.math': 'math', math: 'math', 'system.string': 'string', string: 'string', 'system.int32': 'int', int: 'int', int32: 'int',
  'system.datetime': 'datetime', datetime: 'datetime', 'system.environment': 'environment', environment: 'environment',
  'system.io.file': 'file', file: 'file', 'system.io.directory': 'directory', directory: 'directory', 'system.io.path': 'path', path: 'path' };

/** Call or read [typeName]::member. `args` is null for a property. */
export function callStatic(typeName, member, args, ctx) {
  const key = ALIAS[String(typeName).trim().toLowerCase()];
  if (!key) throw new PSError(`The type [${typeName}] is not supported in this simulator, so [${typeName}]::${member} cannot run here.`, { sim: true });
  const table = TABLE[key];
  const name = Object.keys(table).find((k) => k.toLowerCase() === member.toLowerCase());
  if (!name) throw new PSError(`[${typeName}]::${member} is not supported in this simulator.`, { sim: true });
  return table[name](args || [], ctx);
}
