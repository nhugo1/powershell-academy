// PowerShell values, modeled with plain JavaScript.
//
//   PowerShell            here
//   ----------            ----
//   [string]              JS string
//   [int] / [long]        JS number (integer)
//   [double]              PSDouble (so the formatter knows it is a double:
//                         PowerShell shows doubles differently from ints)
//   [bool]                JS boolean
//   $null                 null
//   arrays                JS arrays
//   enums (e.g. Status)   PSEnum: has a name AND a number. Sorting uses the number!
//   [datetime]            PSDate
//   { script block }      ScriptBlock
//   objects               plain JS objects; type names stored under a Symbol
//                         so they never show up as properties.

export const TYPES = Symbol('typeNames');   // ['System.ServiceProcess.ServiceController', ...]
export const METHODS = Symbol('methods');   // { Stop() {...}, ToString() {...} }
export const HIDDEN = Symbol('hidden');     // internal data (e.g. which file an object came from)

export class PSDouble {
  constructor(v) { this.v = v; }
  valueOf() { return this.v; }
  toString() { return formatDouble(this.v); }
}

export class PSEnum {
  constructor(typeName, name, value) { this.typeName = typeName; this.name = name; this.value = value; }
  valueOf() { return this.value; }
  toString() { return this.name; }
}

export class PSDate {
  constructor(date) { this.d = date; }
  valueOf() { return this.d.getTime(); }
  toString() { return formatDateGeneral(this.d); }
}

export class ScriptBlock {
  constructor(ast, text) { this.ast = ast; this.text = text; }
  toString() { return this.text; }
}

// ---------- enums used by the simulator (values from .NET source) ----------
// dotnet/runtime: ServiceControllerStatus / ServiceStartMode
const ENUMS = {
  'System.ServiceProcess.ServiceControllerStatus': { Stopped: 1, StartPending: 2, StopPending: 3, Running: 4, ContinuePending: 5, PausePending: 6, Paused: 7 },
  'System.ServiceProcess.ServiceStartMode': { Boot: 0, System: 1, Automatic: 2, Manual: 3, Disabled: 4 },
  'System.DayOfWeek': { Sunday: 0, Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6 },
};

export function makeEnum(typeName, name) {
  const table = ENUMS[typeName];
  const key = Object.keys(table).find((k) => k.toLowerCase() === String(name).toLowerCase());
  if (key === undefined) return null;
  return new PSEnum(typeName, key, table[key]);
}

// ---------- objects ----------

/** Create an object with type names, properties and optional methods. */
export function psObject(typeNames, props, methods = null, hidden = null) {
  const o = { ...props };
  Object.defineProperty(o, TYPES, { value: typeNames, enumerable: false });
  if (methods) Object.defineProperty(o, METHODS, { value: methods, enumerable: false });
  if (hidden) Object.defineProperty(o, HIDDEN, { value: hidden, enumerable: false });
  return o;
}

export const isPSObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) &&
  !(v instanceof PSDouble) && !(v instanceof PSEnum) && !(v instanceof PSDate) && !(v instanceof ScriptBlock) &&
  !(v instanceof PSHashtable);

/** Hashtable with case-insensitive keys that remembers original key spelling. */
export class PSHashtable {
  constructor() { this.map = new Map(); }
  set(k, v) { this.map.set(String(k).toLowerCase(), [k, v]); }
  get(k) { return this.map.get(String(k).toLowerCase())?.[1]; }
  has(k) { return this.map.has(String(k).toLowerCase()); }
  entries() { return [...this.map.values()]; }
}

/** The .NET type names of a value, most specific first. */
export function typeNamesOf(v) {
  if (v === null || v === undefined) return [];
  if (typeof v === 'string') return ['System.String', 'System.Object'];
  if (typeof v === 'boolean') return ['System.Boolean', 'System.ValueType', 'System.Object'];
  if (typeof v === 'number') return ['System.Int32', 'System.ValueType', 'System.Object'];
  if (v instanceof PSDouble) return ['System.Double', 'System.ValueType', 'System.Object'];
  if (v instanceof PSEnum) return [v.typeName, 'System.Enum', 'System.ValueType', 'System.Object'];
  if (v instanceof PSDate) return ['System.DateTime', 'System.ValueType', 'System.Object'];
  if (v instanceof ScriptBlock) return ['System.Management.Automation.ScriptBlock', 'System.Object'];
  if (v instanceof PSHashtable) return ['System.Collections.Hashtable', 'System.Object'];
  if (Array.isArray(v)) return ['System.Object[]', 'System.Array', 'System.Object'];
  return v[TYPES] || ['System.Management.Automation.PSCustomObject', 'System.Object'];
}

// ---------- numbers ----------

export const isNumber = (v) => typeof v === 'number' || v instanceof PSDouble;
export const isDouble = (v) => v instanceof PSDouble;

/** Make a PowerShell number from a JS number: integers stay ints, others become doubles. */
export function num(n, forceDouble = false) {
  if (!forceDouble && Number.isInteger(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER) return n;
  return new PSDouble(n);
}

/**
 * Doubles convert to text with 15 significant digits (like .NET "G15"),
 * which is what PowerShell shows: 0.1 + 0.2 displays as 0.3.
 */
export function formatDouble(x) {
  if (Number.isNaN(x)) return 'NaN';
  if (x === Infinity) return 'Infinity';
  if (x === -Infinity) return '-Infinity';
  if (x === 0) return '0';
  const exp = Math.floor(Math.log10(Math.abs(Number(x.toPrecision(15)))));
  if (exp >= 15 || exp < -5) {
    // Scientific: mantissa, then E+XX (at least two exponent digits).
    let [m, e] = x.toExponential(14).split('e');
    m = m.replace(/\.?0+$/, '');
    const en = Number(e);
    return `${m}E${en < 0 ? '-' : '+'}${String(Math.abs(en)).padStart(2, '0')}`;
  }
  return String(Number(x.toPrecision(15)));
}

/** Round half to even, like PowerShell's [int]/[long] conversion of a double. */
export function roundHalfEven(x) {
  const f = Math.floor(x);
  const diff = x - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** "N2"-style: thousands separators, fixed decimals (en-US). */
export function formatN(x, decimals) {
  return x.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

// ---------- dates (en-US) ----------

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function h12(d) { const h = d.getHours() % 12; return h === 0 ? 12 : h; }
const pad2 = (n) => String(n).padStart(2, '0');
const ampm = (d) => (d.getHours() < 12 ? 'AM' : 'PM');

export const shortDate = (d) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
export const shortTime = (d) => `${h12(d)}:${pad2(d.getMinutes())} ${ampm(d)}`;
export const longTime = (d) => `${h12(d)}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())} ${ampm(d)}`;
export const longDate = (d) => `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
/** Default ToString(): 12/19/2026 6:31:00 AM */
export const formatDateGeneral = (d) => `${shortDate(d)} ${longTime(d)}`;
/** How Get-Date displays: Saturday, December 19, 2026 6:31:00 AM */
export const formatDateFull = (d) => `${longDate(d)} ${longTime(d)}`;
export const dayName = (d) => DAYS[d.getDay()];

/** A small subset of .NET custom date format strings (Get-Date -Format). */
export function formatDateCustom(d, fmt) {
  const tokens = /yyyy|yy|MMMM|MMM|MM|M|dddd|ddd|dd|d|HH|H|hh|h|mm|m|ss|s|tt|'[^']*'|./g;
  return fmt.replace(tokens, (t) => {
    switch (t) {
      case 'yyyy': return String(d.getFullYear());
      case 'yy': return pad2(d.getFullYear() % 100);
      case 'MMMM': return MONTHS[d.getMonth()];
      case 'MMM': return MONTHS[d.getMonth()].slice(0, 3);
      case 'MM': return pad2(d.getMonth() + 1);
      case 'M': return String(d.getMonth() + 1);
      case 'dddd': return DAYS[d.getDay()];
      case 'ddd': return DAYS[d.getDay()].slice(0, 3);
      case 'dd': return pad2(d.getDate());
      case 'd': return String(d.getDate());
      case 'HH': return pad2(d.getHours());
      case 'H': return String(d.getHours());
      case 'hh': return pad2(h12(d));
      case 'h': return String(h12(d));
      case 'mm': return pad2(d.getMinutes());
      case 'm': return String(d.getMinutes());
      case 'ss': return pad2(d.getSeconds());
      case 's': return String(d.getSeconds());
      case 'tt': return ampm(d);
      default: return t.startsWith("'") ? t.slice(1, -1) : t;
    }
  });
}

/** Parse the date strings learners type: 2026-12-19, 2026-12-19 06:31, 12/19/2026, 12/19/2026 6:31 PM */
export function parseDate(s) {
  const str = String(s).trim();
  let m = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?: ?(AM|PM))?)?$/i);
  if (m) {
    let h = +(m[4] || 0);
    if (m[7]) { const pm = m[7].toUpperCase() === 'PM'; if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; }
    return new Date(+m[1], +m[2] - 1, +m[3], h, +(m[5] || 0), +(m[6] || 0));
  }
  m = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (\d{1,2}):(\d{2})(?::(\d{2}))?(?: ?(AM|PM))?)?$/i);
  if (m) {
    let h = +(m[4] || 0);
    if (m[7]) { const pm = m[7].toUpperCase() === 'PM'; if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; }
    return new Date(+m[3], +m[1] - 1, +m[2], h, +(m[5] || 0), +(m[6] || 0));
  }
  return null;
}

// ---------- conversion ----------

/** PowerShell's conversion of any value to a string. */
export function toStr(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'number') return String(v);
  if (v instanceof PSDouble || v instanceof PSEnum || v instanceof PSDate || v instanceof ScriptBlock) return v.toString();
  if (v instanceof PSHashtable) return 'System.Collections.Hashtable';
  if (Array.isArray(v)) return v.map(toStr).join(' '); // $OFS is a space
  if (v[METHODS]?.ToString) return v[METHODS].ToString.call(v);
  // A custom object converts like @{Name=Spooler; Status=Running}
  return '@{' + Object.keys(v).map((k) => `${k}=${toStr(v[k])}`).join('; ') + '}';
}

/** Number conversion; returns NaN if the value cannot be converted. */
export function toNumber(v) {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return v;
  if (v instanceof PSDouble || v instanceof PSEnum) return v.valueOf();
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const t = v.trim();
    if (t === '') return 0;
    const lit = parseNumberLiteral(t);
    return lit === null ? NaN : Number(lit);
  }
  return NaN;
}

const SUFFIX = { kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4, pb: 1024 ** 5 };

/** Parse "42", "1.5", "100MB", "0x1F", "1e3". Returns a PS number or null. */
export function parseNumberLiteral(text) {
  const m = String(text).match(/^([+-]?)(0x[0-9a-f]+|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(kb|mb|gb|tb|pb)?$/i);
  if (!m) return null;
  const [, sign, body, suf] = m;
  let n = body.toLowerCase().startsWith('0x') ? parseInt(body, 16) : Number(body);
  const isDbl = /[.e]/i.test(body) && !body.toLowerCase().startsWith('0x');
  if (suf) n *= SUFFIX[suf.toLowerCase()];
  if (sign === '-') n = -n;
  return isDbl && !(suf && Number.isInteger(n)) ? new PSDouble(n) : num(n);
}

/** PowerShell truthiness. */
export function toBool(v) {
  if (v === null || v === undefined) return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.length > 0;
  if (isNumber(v)) return v.valueOf() !== 0;
  if (Array.isArray(v)) return v.length === 0 ? false : v.length === 1 ? toBool(v[0]) : true;
  return true;
}

/** Turn a value into the list of items it sends down the pipeline. */
export function enumerate(v) {
  if (v === null || v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}
