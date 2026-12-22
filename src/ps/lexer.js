// The lexer turns text into tokens.
//
// PowerShell has two tokenizing MODES, and this is the key idea to learn:
//
//   Expression mode (e.g. the start of  2 + 3  or  $x -eq 5):
//     numbers are numbers, -eq is an operator, + is plus.
//
//   Argument mode (after a command name, e.g.  Get-ChildItem C:\Temp *.log):
//     a bare word like  C:\Temp  or  Spooler  is a STRING without quotes,
//     -Name is a PARAMETER name, and  *.log  is just text.
//
// The parser asks for the next token and says which mode it is in.
// Each token records its start/end position (for errors and tab completion)
// and whether whitespace came before it (needed for $x.Name vs $x .Name).

import { PSError } from './errors.js';
import { parseNumberLiteral } from './values.js';

// Operators written with a dash, e.g. -eq. Prefixes c/i are case-sensitive / insensitive.
const BASE_OPS = ['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'like', 'notlike', 'match', 'notmatch',
  'contains', 'notcontains', 'in', 'notin', 'replace', 'split', 'join', 'is', 'isnot', 'as', 'f'];
const LOGIC_OPS = ['and', 'or', 'xor', 'not', 'band', 'bor'];
export const DASH_OPS = new Set([
  ...BASE_OPS, ...LOGIC_OPS,
  ...BASE_OPS.filter((o) => !['is', 'isnot', 'as', 'f', 'join'].includes(o)).flatMap((o) => ['c' + o, 'i' + o]),
]);

const isSpace = (c) => c === ' ' || c === '\t' || c === '\u00a0';
const isDigit = (c) => c >= '0' && c <= '9';
const isIdStart = (c) => /[A-Za-z_]/.test(c);
const isIdChar = (c) => /[A-Za-z0-9_]/.test(c);
// Characters that end a bare word in argument mode.
const ARG_END = new Set([' ', '\t', '\n', '\r', '|', ';', '(', ')', '{', '}', ',', '\u00a0']);

export class Lexer {
  constructor(text) {
    this.text = text;
    this.pos = 0;
  }

  /** Look at the next token without consuming it. */
  peek(mode) {
    const save = this.pos;
    const t = this.next(mode);
    this.pos = save;
    return t;
  }

  /** Character at the current position (after optional whitespace skip). */
  peekChar(skipSpace = true) {
    let p = this.pos;
    if (skipSpace) while (p < this.text.length && isSpace(this.text[p])) p++;
    return this.text[p];
  }

  error(msg, at = this.pos) {
    const e = new PSError(msg, { category: 'ParserError' });
    e.pos = at;
    return e;
  }

  /** Skip spaces, tabs, comments and line continuations (backtick + newline). */
  skipTrivia() {
    const t = this.text;
    let skipped = false;
    for (;;) {
      const c = t[this.pos];
      if (isSpace(c)) { this.pos++; skipped = true; continue; }
      if (c === '`' && (t[this.pos + 1] === '\n' || t[this.pos + 1] === '\r')) {
        this.pos += t[this.pos + 1] === '\r' && t[this.pos + 2] === '\n' ? 3 : 2;
        skipped = true;
        continue;
      }
      if (c === '<' && t[this.pos + 1] === '#') {
        const end = t.indexOf('#>', this.pos + 2);
        this.pos = end < 0 ? t.length : end + 2;
        skipped = true;
        continue;
      }
      if (c === '#') {
        while (this.pos < t.length && t[this.pos] !== '\n') this.pos++;
        skipped = true;
        continue;
      }
      return skipped;
    }
  }

  tok(type, start, extra = {}) {
    return { type, start, end: this.pos, text: this.text.slice(start, this.pos), ...extra };
  }

  /** Read the next token. mode: 'expr' or 'arg'. */
  next(mode = 'expr') {
    const spaceBefore = this.skipTrivia() || this.pos === 0;
    const t = this.text;
    const start = this.pos;
    const c = t[this.pos];
    const n1 = t[this.pos + 1];
    const mk = (type, len, extra) => { this.pos += len; return { ...this.tok(type, start, extra), spaceBefore }; };

    if (this.pos >= t.length) return { type: 'EOF', start, end: start, text: '', spaceBefore };

    // ---- tokens that are the same in both modes ----
    if (c === '\n' || c === '\r') { return mk('NewLine', c === '\r' && n1 === '\n' ? 2 : 1); }
    if (c === ';') return mk('Semi', 1);
    if (c === '|' && n1 === '|') throw this.error("The token '||' is a PowerShell 7 pipeline chain operator; this simulator does not support it yet.");
    if (c === '|') return mk('Pipe', 1);
    if (c === '(') return mk('LParen', 1);
    if (c === ')') return mk('RParen', 1);
    if (c === '{') return mk('LBrace', 1);
    if (c === '}') return mk('RBrace', 1);
    if (c === ',') return mk('Comma', 1);
    if (c === '$' && n1 === '(') return mk('SubExpr', 2);
    if (c === '@' && n1 === '(') return mk('ArrayExpr', 2);
    if (c === '@' && n1 === '{') return mk('HashStart', 2);
    if (c === '@' && (n1 === '"' || n1 === "'") && /^[ \t]*\r?\n/.test(t.slice(this.pos + 2))) return this.readHereString(start, spaceBefore, n1);
    if (c === "'") return this.readSingleQuoted(start, spaceBefore);
    if (c === '"') return this.readDoubleQuoted(start, spaceBefore);
    if (c === '$') return this.readVariable(start, spaceBefore);

    // Redirection: >  >>  2>&1  6>&1  *>&1
    const redir = t.slice(this.pos).match(/^(?:[1-6*])?>>?(?:&[1-6])?/);
    if (redir && (c === '>' || (t[this.pos + 1] === '>' && (isDigit(c) || c === '*')))) {
      return mk('Redirect', redir[0].length, { value: redir[0] });
    }

    return mode === 'arg' ? this.readArgToken(start, spaceBefore) : this.readExprToken(start, spaceBefore);
  }

  // ---------- argument mode ----------
  readArgToken(start, spaceBefore) {
    const t = this.text;
    const c = t[this.pos];
    // -Name or -Name:value (a dash followed by a letter)
    if ((c === '-' || c === '\u2013') && t[this.pos + 1] && isIdStart(t[this.pos + 1])) {
      let p = this.pos + 1;
      while (p < t.length && !ARG_END.has(t[p]) && t[p] !== ':') p++;
      const name = t.slice(this.pos + 1, p);
      const hasColon = t[p] === ':';
      this.pos = hasColon ? p + 1 : p;
      return { ...this.tok('Parameter', start, { name, hasColon }), spaceBefore };
    }
    if (c === '-' && t[this.pos + 1] === '-' && t[this.pos + 2] === '%') {
      throw this.error('The stop-parsing token (--%) is not supported in this simulator.');
    }
    // A bare word: read until a delimiter. Quotes inside a word are kept as text.
    let p = this.pos;
    while (p < t.length && !ARG_END.has(t[p])) {
      if (t[p] === '`' && p + 1 < t.length) p += 2; else p++;
    }
    const raw = t.slice(this.pos, p);
    this.pos = p;
    const n = parseNumberLiteral(raw);
    if (n !== null) return { ...this.tok('Number', start, { value: n }), spaceBefore };
    const value = raw.replace(/`(.)/g, '$1');
    return { ...this.tok('Generic', start, { value }), spaceBefore };
  }

  // ---------- expression mode ----------
  readExprToken(start, spaceBefore) {
    const t = this.text;
    const c = t[this.pos];
    const n1 = t[this.pos + 1];
    const mk = (type, len, extra) => { this.pos += len; return { ...this.tok(type, start, extra), spaceBefore }; };

    // Numbers (also 100MB, 0x1F, 1.5, .5)
    if (isDigit(c) || (c === '.' && isDigit(n1))) {
      let p = this.pos;
      while (p < t.length && /[0-9A-Za-z.]/.test(t[p])) {
        if (t[p] === '.' && t[p + 1] === '.') break; // range operator 1..5
        p++;
      }
      // exponent sign: 1e-5
      if (/e$/i.test(t.slice(this.pos, p)) && (t[p] === '-' || t[p] === '+') && isDigit(t[p + 1])) {
        p++;
        while (p < t.length && isDigit(t[p])) p++;
      }
      const raw = t.slice(this.pos, p);
      const value = parseNumberLiteral(raw);
      if (value === null) throw this.error(`Unexpected token '${raw}' in expression or statement.`, start);
      this.pos = p;
      return { ...this.tok('Number', start, { value }), spaceBefore };
    }

    // Dash operators: -eq, -like, -and, -not ... (also the en dash people paste)
    if ((c === '-' || c === '\u2013') && n1 && isIdStart(n1)) {
      let p = this.pos + 1;
      while (p < t.length && isIdChar(t[p])) p++;
      const word = t.slice(this.pos + 1, p).toLowerCase();
      if (DASH_OPS.has(word)) {
        this.pos = p;
        return { ...this.tok('Op', start, { value: '-' + word }), spaceBefore };
      }
      throw this.error(`Unexpected token '${t.slice(this.pos, p)}' in expression or statement.`, start);
    }

    if (c === '.' && n1 === '.') return mk('DotDot', 2);
    if (c === ':' && n1 === ':') return mk('ColonColon', 2);
    if (c === '.') return mk('Dot', 1);
    if (c === '[') return mk('LBracket', 1);
    if (c === ']') return mk('RBracket', 1);
    if (c === '=' && n1 === '=') {
      // golden b05-eqeq: PowerShell points at the value LEFT of "==" (it sees an assignment to it).
      let b = start;
      while (b > 0 && /\s/.test(t[b - 1])) b--;
      while (b > 0 && !/[\s(]/.test(t[b - 1])) b--;
      throw this.error('The assignment expression is not valid. The input to an assignment operator must be an object that is able to accept assignments, such as a variable or a property.', b);
    }
    if ((c === '+' || c === '-' || c === '*' || c === '/') && n1 === '=') return mk('AssignOp', 2, { value: c + '=' });
    if (c === '=') return mk('Assign', 1, { value: '=' });
    if (c === '!' && n1 === '=') throw this.error("Unexpected token '!=' in expression or statement.", start); // checked in pwsh 7.7.1
    if ((c === '+' || c === '-') && n1 === c) return mk('IncDec', 2, { value: c + c });
    if ('+-*/%!'.includes(c)) return mk('Op', 1, { value: c });
    if (c === '&') return mk('Amp', 1);
    if (c === '<') throw this.error("The '<' operator is reserved for future use.", start); // golden b05-lt
    if (c === '>') throw this.error("'>' is not a comparison operator in PowerShell. Use -gt. (In real PowerShell, > redirects output to a file.)", start);

    // An identifier in expression mode: property and method names after a dot,
    // and hashtable keys. (Command names are always read in argument mode.)
    if (isIdStart(c)) {
      let p = this.pos;
      while (p < t.length && isIdChar(t[p])) p++;
      const value = t.slice(this.pos, p);
      this.pos = p;
      return { ...this.tok('Generic', start, { value }), spaceBefore };
    }
    throw this.error(`Unexpected token '${c}' in expression or statement.`, start);
  }

  // ---------- strings and variables ----------
  /** @" ... "@ and @' ... '@ : the opening mark ends its line, the closing mark starts a line. */
  readHereString(start, spaceBefore, quote) {
    const t = this.text;
    const bodyStart = t.indexOf('\n', this.pos) + 1;
    const closeRe = new RegExp('(^|\\n)' + quote + '@', 'g');
    closeRe.lastIndex = Math.max(bodyStart - 1, 0);
    const m = closeRe.exec(t);
    if (!m) throw this.error(`The here-string is missing the terminator: ${quote}@.`, start);
    const bodyEnd = m[1] ? m.index : m.index;   // text before the newline that precedes the closing mark
    let body = t.slice(bodyStart, bodyEnd);
    body = body.replace(/\r$/, '');
    if (m.index < bodyStart) body = '';
    this.pos = m.index + m[0].length;
    return quote === "'"
      ? { ...this.tok('String', start, { value: body, expandable: false }), spaceBefore }
      : { ...this.tok('String', start, { raw: body, expandable: true, here: true }), spaceBefore };
  }

  readSingleQuoted(start, spaceBefore) {
    const t = this.text;
    let p = this.pos + 1;
    let value = '';
    for (;;) {
      if (p >= t.length) throw this.error('The string is missing the terminator: \'.', start);
      const ch = t[p];
      if (ch === "'" || ch === '\u2019' || ch === '\u2018') {
        if (t[p + 1] === "'") { value += "'"; p += 2; continue; }
        p++;
        break;
      }
      value += ch;
      p++;
    }
    this.pos = p;
    return { ...this.tok('String', start, { value, expandable: false }), spaceBefore };
  }

  readDoubleQuoted(start, spaceBefore) {
    // Keep the raw inside text; the parser splits it into literal parts,
    // $variables and $( sub-expressions ).
    const t = this.text;
    let p = this.pos + 1;
    let depth = 0;
    for (;;) {
      if (p >= t.length) throw this.error('The string is missing the terminator: ".', start);
      const ch = t[p];
      if (ch === '`') { p += 2; continue; }
      if (depth === 0 && ch === '"') {
        if (t[p + 1] === '"') { p += 2; continue; }
        break;
      }
      if (ch === '$' && t[p + 1] === '(') { depth++; p += 2; continue; }
      if (depth > 0 && ch === ')') { depth--; p++; continue; }
      if (depth > 0 && (ch === "'" || ch === '"')) {
        // skip a quoted string inside $( ... )
        const q = ch;
        p++;
        while (p < t.length && t[p] !== q) p++;
        p++;
        continue;
      }
      p++;
    }
    const raw = t.slice(this.pos + 1, p);
    this.pos = p + 1;
    return { ...this.tok('String', start, { raw, expandable: true }), spaceBefore };
  }

  readVariable(start, spaceBefore) {
    const t = this.text;
    let p = this.pos + 1;
    let name;
    if (t[p] === '{') {
      const end = t.indexOf('}', p);
      if (end < 0) throw this.error('Missing closing } in variable name.', start);
      name = t.slice(p + 1, end);
      p = end + 1;
    } else if (t[p] === '_' && !isIdChar(t[p + 1] || '')) {
      name = '_';
      p++;
    } else if (t[p] === '?' || t[p] === '^' || t[p] === '$') {
      name = t[p];
      p++;
    } else {
      const s = p;
      while (p < t.length && (isIdChar(t[p]) || (t[p] === ':' && /env|global|script|local/i.test(t.slice(s, p)) && isIdStart(t[p + 1] || '')))) p++;
      name = t.slice(s, p);
      if (!name) throw this.error("Variable reference is not valid. '$' was not followed by a valid variable name character.", start);
    }
    this.pos = p;
    return { ...this.tok('Variable', start, { name }), spaceBefore };
  }
}
