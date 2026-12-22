// The parser turns tokens into a tree (AST) the evaluator can walk.
//
// Grammar (the subset this simulator supports):
//
//   script      := statement ( (';' | newline) statement )*
//   statement   := assignment | pipeline
//   assignment  := $var ('=' | '+=' ...) pipeline
//   pipeline    := element ( '|' command )*
//   element     := command | expression        (expressions only first!)
//   command     := name ( -Param[:value] | argument )*
//
// Expression precedence, lowest to highest (from about_Operator_Precedence):
//
//   -and -or -xor            (same level, left to right!)
//   comparison: -eq -like -match -contains -in -replace ...
//   + -
//   * / %
//   unary -  (negative)
//   ..       (range)
//   -not !
//   ,        (array) -- binds tighter than + so  1,2 + 3  is  (1,2) + 3
//   postfix: .Property  .Method()  [index]
//
// Node shapes are listed in ast.js.

import { Lexer } from './lexer.js';
import { PSError, MSG } from './errors.js';
import { ScriptBlock } from './values.js';
import { parseKeywordStatement, readBracketBody } from './statements.js';

const COMPARISON = /^-[ci]?(eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin|replace|split)$|^-(join|is|isnot|as|f)$/;
const LOGICAL = new Set(['-and', '-or', '-xor']);
const END_OF_ARGS = new Set(['EOF', 'NewLine', 'Semi', 'Pipe', 'RParen', 'RBrace']);

export class Parser {
  constructor(text) {
    this.text = text;
    this.lx = new Lexer(text);
  }

  // ---------- helpers ----------
  peek(mode = 'expr') { return this.lx.peek(mode); }
  next(mode = 'expr') { return this.lx.next(mode); }
  expect(type, mode, what) {
    const t = this.next(mode);
    if (t.type !== type) throw this.err(what || `Missing ${type}.`, t);
    return t;
  }
  err(msg, tok) {
    const e = new PSError(msg, { category: 'ParserError' });
    e.pos = tok ? tok.start : this.lx.pos;
    return e;
  }
  skipNewlines() {
    while (['NewLine', 'Semi'].includes(this.peek('arg').type)) this.next('arg');
  }

  // ---------- entry points ----------

  /** Parse a whole script (or one terminal line). */
  parseScript() {
    const statements = this.parseStatements('EOF');
    return { type: 'Script', statements };
  }

  /** Statements until the given closing token type (not consumed). */
  parseStatements(endType) {
    const out = [];
    for (;;) {
      this.skipNewlines();
      const t = this.peek('arg');
      if (t.type === endType || t.type === 'EOF') break;
      out.push(this.parseStatement());
      const after = this.peek('arg');
      if (!['NewLine', 'Semi', endType, 'EOF'].includes(after.type)) {
        throw this.err(`Unexpected token '${after.text}' in expression or statement.`, after);
      }
    }
    return out;
  }

  /** One statement. Every node records where it sits in the text (start/end), for error messages. */
  parseStatement() {
    let start;
    try { start = this.peek('arg').start; } catch { start = this.lx.pos; }
    const node = this.parseStatementInner();
    if (node.start === undefined) { node.start = start; node.end = this.lx.pos; }
    return node;
  }

  parseStatementInner() {
    const kw = parseKeywordStatement(this);
    if (kw) return kw;
    const start = this.lx.pos;
    const pipeline = this.parsePipeline();
    // Assignment: the pipeline was a single variable expression followed by '='
    const nt = this.peek('expr');
    // $i++ and $i--
    if (nt.type === 'IncDec' && pipeline.elements.length === 1 && pipeline.elements[0].type === 'ExprElement' &&
        pipeline.elements[0].expr.type === 'Variable') {
      this.next('expr');
      return { type: 'IncDec', target: pipeline.elements[0].expr, op: nt.value };
    }
    if ((nt.type === 'Assign' || nt.type === 'AssignOp') && pipeline.elements.length === 1 &&
        pipeline.elements[0].type === 'ExprElement' && ['Variable', 'Member', 'Index'].includes(pipeline.elements[0].expr.type)) {
      this.next('expr');
      const value = this.parsePipeline();
      return { type: 'Assignment', op: nt.value, target: pipeline.elements[0].expr, value, start, end: this.lx.pos };
    }
    return pipeline;
  }

  /** Does the upcoming text start an expression (vs a command)? */
  startsExpression() {
    const c = this.lx.peekChar();
    const t = this.lx.text;
    let p = this.lx.pos;
    while (t[p] === ' ' || t[p] === '\t') p++;
    const n1 = t[p + 1];
    if (c === undefined) return false;
    if ('$\'"(@[!{'.includes(c)) return true;
    if (c >= '0' && c <= '9') {
      // "5" is an expression, but a word like "7zip" would be a command
      const word = t.slice(p).match(/^[^\s|;(){},]+/)[0];
      return /^[0-9.]+([eE][+-]?\d+)?(kb|mb|gb|tb|pb)?$/i.test(word) || /^[0-9.]+([eE][+-]?\d+)?(kb|mb|gb|tb|pb)?[\/*%]/i.test(word) || /^\d+\.\./.test(word) || /^0x/i.test(word);
    }
    if (c === '.' && n1 >= '0' && n1 <= '9') return true;
    if (c === '-' && n1 && ((n1 >= '0' && n1 <= '9') || /^-(not|bnot|split|join)\b/i.test(t.slice(p)))) return true;
    return false;
  }

  parsePipeline() {
    const start = this.lx.pos;
    const elements = [];
    for (;;) {
      this.lx.skipTrivia();
      const elStart = this.lx.pos;
      if (this.startsExpression()) {
        if (elements.length > 0) {
          throw this.err(MSG.exprNotFirst(), { start: elStart });
        }
        const expr = this.parseExpression();
        const redirects = this.parseRedirects();
        elements.push({ type: 'ExprElement', expr, redirects, start: elStart, end: this.lx.pos, text: this.text.slice(elStart, this.lx.pos).trim() });
      } else {
        const cmd = this.parseCommand();
        if (!cmd) {
          const t = this.peek('arg');
          if (elements.length === 0) return { type: 'Pipeline', elements, start, end: this.lx.pos };
          throw this.err(t.type === 'EOF' ? 'An empty pipe element is not allowed.' : `Unexpected token '${t.text}' in expression or statement.`, t);
        }
        elements.push(cmd);
      }
      if (this.peek('arg').type === 'Pipe') {
        this.next('arg');
        // allow a newline right after '|'
        while (this.peek('arg').type === 'NewLine') this.next('arg');
        continue;
      }
      break;
    }
    return { type: 'Pipeline', elements, start, end: this.lx.pos };
  }

  parseRedirects() {
    const out = [];
    while (this.peek('arg').type === 'Redirect') {
      const r = this.next('arg');
      if (/&\d$/.test(r.value)) { out.push({ op: r.value }); continue; }
      if (!/^[12*]?>>?$/.test(r.value)) throw this.err(`Redirecting stream ${r.value[0]} to a file is not supported in this simulator.`, r);
      // > file, >> file (append), 2> file (errors), *> file (everything)
      out.push({ op: r.value, target: this.parseArgValue() });
    }
    return out;
  }

  // ---------- commands ----------
  parseCommand() {
    const start = this.lx.pos;
    let nameTok = this.peek('arg');
    if (nameTok.type === 'Amp') { this.next('expr'); nameTok = this.peek('arg'); }
    if (nameTok.type === 'String') {
      // & 'Get-Service' or "Get-Service" as a command name
      this.next('arg');
    } else if (nameTok.type === 'Generic' || nameTok.type === 'Parameter' || nameTok.type === 'Number') {
      this.next('arg');
    } else {
      return null;
    }
    const name = nameTok.type === 'Generic' ? nameTok.value : nameTok.type === 'String' ? (nameTok.value ?? nameTok.raw) : nameTok.text;
    const args = [];
    const redirects = [];
    for (;;) {
      const t = this.peek('arg');
      if (END_OF_ARGS.has(t.type)) break;
      if (t.type === 'Redirect') { redirects.push(...this.parseRedirects()); continue; }
      if (t.type === 'Parameter') {
        this.next('arg');
        const p = { kind: 'param', name: t.name, start: t.start, end: t.end, text: t.text };
        if (t.hasColon) {
          p.value = this.parseArgValue();
          p.end = this.lx.pos;
        }
        args.push(p);
        continue;
      }
      // Splatting: @params passes a hashtable's keys as named parameters.
      const sp = /^[ \t]*@([A-Za-z_]\w*)(?=[\s|;)}]|$)/.exec(this.text.slice(this.lx.pos));
      if (sp) {
        const sStart = this.lx.pos;
        this.lx.pos += sp[0].length;
        args.push({ kind: 'splat', name: sp[1], start: sStart, end: this.lx.pos, text: '@' + sp[1] });
        continue;
      }
      const aStart = this.lx.pos;
      const value = this.parseArgValue();
      args.push({ kind: 'arg', value, start: aStart, end: this.lx.pos, text: this.text.slice(aStart, this.lx.pos).trim() });
    }
    return {
      type: 'Command', name, nameStart: nameTok.start, nameEnd: nameTok.end, args, redirects,
      start, end: this.lx.pos, text: this.text.slice(start, this.lx.pos).trim(),
    };
  }

  /** One argument value; commas join values into an array: Name, Status */
  parseArgValue() {
    const first = this.parseArgPrimary();
    if (this.peek('arg').type !== 'Comma') return first;
    const items = [first];
    while (this.peek('arg').type === 'Comma') {
      this.next('arg');
      while (this.peek('arg').type === 'NewLine') this.next('arg');
      items.push(this.parseArgPrimary());
    }
    return { type: 'ArrayLiteral', items };
  }

  parseArgPrimary() {
    const t = this.peek('arg');
    switch (t.type) {
      case 'Generic': this.next('arg'); return { type: 'Literal', value: t.value, bare: true };
      case 'Number': this.next('arg'); return { type: 'Literal', value: t.value };
      case 'String': case 'Variable': case 'LParen': case 'SubExpr': case 'ArrayExpr':
      case 'LBrace': case 'HashStart':
        // Values that look the same in both modes: parse as an expression primary
        // (with .Member access if written with no space: $_.Name).
        return this.parsePostfix(this.parsePrimary('arg'));
      case 'Parameter':
        throw this.err(`Unexpected parameter '${t.text}'.`, t);
      default:
        throw this.err(`Unexpected token '${t.text}' in expression or statement.`, t);
    }
  }

  // ---------- expressions ----------
  parseExpression() { return this.parseLogical(); }

  parseLogical() {
    let left = this.parseComparison();
    for (;;) {
      const t = this.peek('expr');
      if (t.type === 'Op' && LOGICAL.has(t.value)) {
        this.next('expr');
        this.skipLineBreaksInExpression();
        left = { type: 'Binary', op: t.value, left, right: this.parseComparison() };
      } else return left;
    }
  }

  parseComparison() {
    let left = this.parseAdditive();
    for (;;) {
      const t = this.safePeekOp();
      if (t && COMPARISON.test(t.value)) {
        this.next('expr');
        if (/^-(is|isnot|as)$/i.test(t.value) && this.peek('expr').type === 'LBracket') {
          const lb = this.next('expr');
          left = { type: 'Binary', op: t.value, left, right: { type: 'TypeLit', typeName: readBracketBody(this, lb) } };
          continue;
        }
        left = { type: 'Binary', op: t.value, left, right: this.parseAdditive() };
      } else return left;
    }
  }

  parseAdditive() {
    let left = this.parseMultiplicative();
    for (;;) {
      const t = this.safePeekOp();
      if (t && (t.value === '+' || t.value === '-')) {
        this.next('expr');
        left = { type: 'Binary', op: t.value, left, right: this.parseMultiplicative() };
      } else return left;
    }
  }

  parseMultiplicative() {
    let left = this.parseUnaryMinus();
    for (;;) {
      const t = this.safePeekOp();
      if (t && ['*', '/', '%'].includes(t.value)) {
        this.next('expr');
        left = { type: 'Binary', op: t.value, left, right: this.parseUnaryMinus() };
      } else return left;
    }
  }

  parseUnaryMinus() {
    const t = this.peek('expr');
    if (t.type === 'Op' && (t.value === '-' || t.value === '+')) {
      this.next('expr');
      return { type: 'Unary', op: t.value, operand: this.parseUnaryMinus() };
    }
    return this.parseRange();
  }

  parseRange() {
    const left = this.parseNot();
    if (this.peek('expr').type === 'DotDot') {
      this.next('expr');
      return { type: 'Range', from: left, to: this.parseNot() };
    }
    return left;
  }

  parseNot() {
    const t = this.peek('expr');
    if (t.type === 'Op' && (t.value === '-not' || t.value === '!')) {
      this.next('expr');
      return { type: 'Unary', op: '-not', operand: this.parseNot() };
    }
    if (t.type === 'Op' && (t.value === '-join' || t.value === '-split')) {
      this.next('expr');
      return { type: 'Unary', op: t.value, operand: this.parseNot() };
    }
    return this.parseComma();
  }

  parseComma() {
    const first = this.parsePostfix(this.parsePrimary('expr'));
    if (this.peek('expr').type !== 'Comma') return first;
    const items = [first];
    while (this.peek('expr').type === 'Comma') {
      this.next('expr');
      items.push(this.parsePostfix(this.parsePrimary('expr')));
    }
    return { type: 'ArrayLiteral', items };
  }

  /** Peek an operator token, or null if the next token is not an operator. */
  safePeekOp() {
    let t;
    try { t = this.peek('expr'); } catch { return null; }
    return t.type === 'Op' ? t : null;
  }

  skipLineBreaksInExpression() {
    while (this.peek('expr').type === 'NewLine') this.next('expr');
  }

  /** [Type]::Member or [Type]::Method(args) */
  parseStaticMember(typeName, startTok) {
    this.next('expr');   // ::
    const nameTok = this.next('expr');
    if (nameTok.type !== 'Generic') throw this.err('Missing member name after the :: operator.', nameTok);
    const after = this.peek('expr');
    let args = null;
    if (after.type === 'LParen' && !after.spaceBefore) {
      this.next('expr');
      args = [];
      if (this.peek('expr').type !== 'RParen') {
        for (;;) {
          args.push(this.parseLogicalNoComma());
          if (this.peek('expr').type === 'Comma') { this.next('expr'); continue; }
          break;
        }
      }
      this.expect('RParen', 'expr', "Missing closing ')' in method call.");
    }
    return { type: 'Static', typeName, member: nameTok.value, args, start: startTok.start, end: this.lx.pos };
  }

  /** .Property, .Method(args), [index] -- only when written with no space before. */
  parsePostfix(node) {
    for (;;) {
      let t;
      try { t = this.peek('expr'); } catch { return node; }
      if (t.spaceBefore) return node;
      if (t.type === 'Dot') {
        this.next('expr');
        const nameTok = this.next('expr');
        let name;
        if (nameTok.type === 'Generic') name = nameTok.value;
        else if (nameTok.type === 'String') name = nameTok.value ?? nameTok.raw;
        else throw this.err('Missing property name after the dot.', nameTok);
        const after = this.peek('expr');
        if (after.type === 'LParen' && !after.spaceBefore) {
          this.next('expr');
          const args = [];
          if (this.peek('expr').type !== 'RParen') {
            for (;;) {
              args.push(this.parseLogicalNoComma());
              if (this.peek('expr').type === 'Comma') { this.next('expr'); continue; }
              break;
            }
          }
          this.expect('RParen', 'expr', "Missing closing ')' in method call.");
          node = { type: 'MethodCall', target: node, name, args, start: node.start, end: this.lx.pos };
        } else {
          node = { type: 'Member', target: node, name };
        }
        continue;
      }
      if (t.type === 'LBracket') {
        this.next('expr');
        const index = this.parseExpression();
        this.expect('RBracket', 'expr', "Missing ']' after array index expression.");
        node = { type: 'Index', target: node, index };
        continue;
      }
      return node;
    }
  }

  /** Method arguments are separated by commas, so they cannot use the comma operator. */
  parseLogicalNoComma() {
    const save = this.parseComma;
    this.parseComma = () => this.parsePostfix(this.parsePrimary('expr'));
    try { return this.parseLogical(); } finally { this.parseComma = save; }
  }

  parsePrimary(mode) {
    const t = this.next(mode);
    switch (t.type) {
      case 'Number': return { type: 'Literal', value: t.value };
      case 'String':
        return t.expandable ? this.parseExpandable(t) : { type: 'Literal', value: t.value };
      case 'Variable': return { type: 'Variable', name: t.name, start: t.start, end: t.end };
      case 'LParen': {
        this.skipNewlines();
        const inner = this.parseStatement();
        this.skipNewlines();
        this.expect('RParen', 'arg', "Missing closing ')' in expression.");
        return { type: 'Paren', statement: inner };
      }
      case 'SubExpr': case 'ArrayExpr': {
        const statements = this.parseStatements('RParen');
        this.expect('RParen', 'arg', "Missing closing ')' in subexpression.");
        return { type: t.type === 'SubExpr' ? 'SubExpression' : 'ArrayExpression', statements };
      }
      case 'LBrace': {
        const start = t.start;
        const statements = this.parseStatements('RBrace');
        const close = this.expect('RBrace', 'arg', "Missing closing '}' in statement block.");
        const text = this.text.slice(start, close.end);
        return { type: 'ScriptBlockExpr', script: { type: 'Script', statements }, text };
      }
      case 'HashStart': return this.parseHashtable(t);
      case 'LBracket': {
        // A type cast: [int]$x   [string]5   [pscustomobject]@{ ... }
        const typeName = readBracketBody(this, t);
        if (this.peek('expr').type === 'ColonColon') return this.parseStaticMember(typeName, t);
        const operand = this.parsePostfix(this.parsePrimary('expr'));
        return { type: 'Cast', typeName, operand };
      }
      case 'Generic':
        throw this.err(`Unexpected token '${t.value}' in expression or statement.`, t);
      case 'EOF':
        throw this.err('You must provide a value expression following the operator.', t);
      default:
        throw this.err(`Unexpected token '${t.text}' in expression or statement.`, t);
    }
  }

  parseHashtable() {
    const entries = [];
    for (;;) {
      this.skipNewlines();
      const t = this.next('expr');
      if (t.type === 'RBrace') break;
      let key;
      if (t.type === 'Generic') key = t.value;
      else if (t.type === 'String') key = t.value ?? t.raw;
      else if (t.type === 'Number') key = String(t.value);
      else throw this.err('Missing key before \'=\' in hash literal.', t);
      this.expect('Assign', 'expr', "Missing '=' operator after key in hash literal.");
      const value = this.parseStatement();
      entries.push({ key, value });
      const sep = this.peek('arg');
      if (sep.type === 'Semi' || sep.type === 'NewLine') { this.next('arg'); continue; }
      if (sep.type === 'RBrace') { this.next('arg'); break; }
      throw this.err("Missing statement after '=' in hash literal.", sep);
    }
    return { type: 'Hashtable', entries };
  }

  /** Split a double-quoted string into literal text, $variables and $( sub-expressions ). */
  parseExpandable(tok) {
    const raw = tok.raw;
    const parts = [];
    let buf = '';
    const ESC = { n: '\n', t: '\t', r: '\r', '0': '\0', a: '\x07', b: '\b', f: '\f', v: '\v', e: '\x1b' };
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      if (c === '`' && i + 1 < raw.length) { const n = raw[++i]; buf += ESC[n] ?? n; continue; }
      if (c === '"' && raw[i + 1] === '"') { buf += '"'; i++; continue; }
      if (c === '$' && raw[i + 1] === '(') {
        // find the matching ')'
        let depth = 1;
        let j = i + 2;
        while (j < raw.length && depth > 0) {
          if (raw[j] === '(') depth++;
          else if (raw[j] === ')') depth--;
          else if (raw[j] === "'" || raw[j] === '"') { const q = raw[j]; j++; while (j < raw.length && raw[j] !== q) j++; }
          if (depth > 0) j++;
        }
        if (buf) { parts.push(buf); buf = ''; }
        const inner = new Parser(raw.slice(i + 2, j));
        parts.push({ type: 'SubExpression', statements: inner.parseStatements('EOF') });
        i = j;
        continue;
      }
      if (c === '$') {
        const m = raw.slice(i + 1).match(/^(\{[^}]+\}|_(?![A-Za-z0-9_])|(?:env:)?[A-Za-z_][A-Za-z0-9_]*)/i);
        if (m) {
          if (buf) { parts.push(buf); buf = ''; }
          let name = m[1];
          if (name.startsWith('{')) name = name.slice(1, -1);
          parts.push({ type: 'Variable', name });
          i += m[1].length;
          continue;
        }
      }
      buf += c;
    }
    if (buf || parts.length === 0) parts.push(buf);
    return { type: 'ExpandableString', parts };
  }
}

/** Parse a line or script. Throws PSError (with .pos) on syntax errors. */
export function parse(text) {
  return new Parser(text).parseScript();
}

/** Make a ScriptBlock value from a parsed node. */
export function toScriptBlock(node) {
  return new ScriptBlock(node.script, node.text);
}
