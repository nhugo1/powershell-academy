// Parsing of statement keywords: if, foreach, for, while, do, switch,
// function, try, throw, return, break, continue.
//
// parser.js calls parseKeywordStatement() at the start of every statement.
// It returns a syntax-tree node, or null when the statement is an ordinary
// pipeline (so  1..3 | foreach { ... }  still means ForEach-Object).
//
// Node shapes (the evaluator is in control.js):
//   If        { clauses: [{ cond, body }], elseBody }
//   Foreach   { variable, source, body }
//   For       { init, cond, iter, body }
//   While     { cond, body, doWhile, until }
//   Switch    { value, flags, clauses: [{ label | null, body }] }
//   Function  { name, params, attrs, body }
//   Try       { body, catches: [{ types, body }], finallyBody }
//   Throw / Return { value }     Break / Continue {}
//   Block     { statements }

const KEYWORDS = new Set(['if', 'foreach', 'for', 'while', 'do', 'switch', 'function', 'try', 'throw', 'return', 'break', 'continue']);
// These keywords are only keywords when "(" follows: otherwise they are commands
// (for example  foreach { ... }  is the alias of ForEach-Object).
const NEEDS_PAREN = new Set(['if', 'foreach', 'for', 'while']);

const isWord = (t, word) => t.type === 'Generic' && t.value.toLowerCase() === word;

export function parseKeywordStatement(p) {
  let t;
  try { t = p.peek('arg'); } catch { return null; }
  if (t.type !== 'Generic') return null;
  const kw = t.value.toLowerCase();
  if (!KEYWORDS.has(kw)) return null;
  if (NEEDS_PAREN.has(kw) && p.lx.text[nextNonSpace(p, t.end)] !== '(') return null;

  switch (kw) {
    case 'if': return parseIf(p);
    case 'foreach': return parseForeach(p);
    case 'for': return parseFor(p);
    case 'while': return parseWhile(p);
    case 'do': return parseDo(p);
    case 'switch': return parseSwitch(p);
    case 'function': return parseFunction(p);
    case 'try': return parseTry(p);
    case 'throw': p.next('arg'); return { type: 'Throw', value: endOfStatement(p) ? null : p.parsePipeline() };
    case 'return': p.next('arg'); return { type: 'Return', value: endOfStatement(p) ? null : p.parsePipeline() };
    case 'break': p.next('arg'); return { type: 'Break' };
    case 'continue': p.next('arg'); return { type: 'Continue' };
    default: return null;
  }
}

function nextNonSpace(p, from) {
  let i = from;
  while (p.lx.text[i] === ' ' || p.lx.text[i] === '\t') i++;
  return i;
}

function endOfStatement(p) {
  return ['NewLine', 'Semi', 'RBrace', 'RParen', 'EOF'].includes(p.peek('arg').type);
}

// ---------- pieces ----------

/** { statements } */
function parseBlock(p) {
  p.skipNewlines();
  p.expect('LBrace', 'arg', "Missing statement block after the condition. A block starts with '{'.");
  const statements = p.parseStatements('RBrace');
  p.expect('RBrace', 'arg', "Missing closing '}' in statement block or type definition.");
  return { type: 'Block', statements };
}

/** ( statement ): an assignment is allowed, so  if ($x = 5)  parses. */
function parseCondition(p) {
  p.expect('LParen', 'arg', "Missing '(' after the keyword.");
  p.skipNewlines();
  const cond = p.parseStatement();
  p.skipNewlines();
  p.expect('RParen', 'arg', "Missing closing ')' after the condition.");
  return cond;
}

/**
 * Text between [ and ] when the "[" was already read: "int",
 * "Parameter(Mandatory)", "string[]". Nested brackets and quotes are skipped.
 */
export function readBracketBody(p, openTok) {
  const text = p.text;
  let i = p.lx.pos;
  let depth = 1;
  while (i < text.length && depth > 0) {
    const c = text[i];
    if (c === '[') depth++;
    else if (c === ']') depth--;
    else if (c === "'" || c === '"') { const q = c; i++; while (i < text.length && text[i] !== q) i++; }
    i++;
  }
  if (depth > 0) throw p.err("Missing ']' in the type or attribute.", openTok);
  const body = text.slice(p.lx.pos, i - 1).trim();
  p.lx.pos = i;
  return body;
}

// ---------- if / loops ----------

function parseIf(p) {
  p.next('arg');
  const clauses = [{ cond: parseCondition(p), body: parseBlock(p) }];
  let elseBody = null;
  for (;;) {
    // else / elseif may start on the next line.
    const save = p.lx.pos;
    p.skipNewlines();
    const t = p.peek('arg');
    if (isWord(t, 'elseif')) { p.next('arg'); clauses.push({ cond: parseCondition(p), body: parseBlock(p) }); continue; }
    if (isWord(t, 'else')) { p.next('arg'); elseBody = parseBlock(p); break; }
    p.lx.pos = save;
    break;
  }
  return { type: 'If', clauses, elseBody };
}

function parseForeach(p) {
  p.next('arg');
  p.expect('LParen', 'arg', "Missing '(' after foreach.");
  const v = p.expect('Variable', 'expr', "Missing variable name after 'foreach ('.");
  const inTok = p.next('arg');
  if (!isWord(inTok, 'in')) throw p.err("Missing 'in' after the variable in the foreach statement.", inTok);
  const source = p.parsePipeline();
  p.expect('RParen', 'arg', "Missing closing ')' in the foreach statement.");
  return { type: 'Foreach', variable: v.name, source, body: parseBlock(p) };
}

function parseFor(p) {
  p.next('arg');
  p.expect('LParen', 'arg', "Missing '(' after for.");
  const part = (endType) => {
    if (p.peek('arg').type === endType) return null;
    return p.parseStatement();
  };
  const init = part('Semi');
  p.expect('Semi', 'arg', "Missing ';' after the for loop's starting statement.");
  const cond = part('Semi');
  p.expect('Semi', 'arg', "Missing ';' after the for loop's condition.");
  const iter = part('RParen');
  p.expect('RParen', 'arg', "Missing closing ')' in the for statement.");
  return { type: 'For', init, cond, iter, body: parseBlock(p) };
}

function parseWhile(p) {
  p.next('arg');
  const cond = parseCondition(p);
  return { type: 'While', cond, body: parseBlock(p), doWhile: false, until: false };
}

function parseDo(p) {
  p.next('arg');
  const body = parseBlock(p);
  p.skipNewlines();
  const w = p.next('arg');
  const until = isWord(w, 'until');
  if (!until && !isWord(w, 'while')) throw p.err("Missing 'while' or 'until' after the do block.", w);
  return { type: 'While', cond: parseCondition(p), body, doWhile: true, until };
}

// ---------- switch ----------

function parseSwitch(p) {
  p.next('arg');
  const flags = [];
  while (p.peek('arg').type === 'Parameter') flags.push(p.next('arg').name.toLowerCase());
  p.expect('LParen', 'arg', "Missing '(' after switch.");
  const value = p.parsePipeline();
  p.expect('RParen', 'arg', "Missing closing ')' in the switch statement.");
  p.skipNewlines();
  p.expect('LBrace', 'arg', "Missing '{' in the switch statement.");
  const clauses = [];
  for (;;) {
    p.skipNewlines();
    const t = p.peek('arg');
    if (t.type === 'RBrace') break;
    if (t.type === 'EOF') throw p.err("Missing closing '}' in the switch statement.", t);
    let label = null;
    if (isWord(t, 'default')) p.next('arg');
    else label = p.parseArgPrimary();
    clauses.push({ label, body: parseBlock(p) });
  }
  p.expect('RBrace', 'arg', "Missing closing '}' in the switch statement.");
  return { type: 'Switch', value, flags, clauses };
}

// ---------- functions ----------

function parseFunction(p) {
  p.next('arg');
  const nameTok = p.next('arg');
  if (nameTok.type !== 'Generic') throw p.err('Missing function name after the function keyword.', nameTok);
  let params = null;
  if (p.peek('arg').type === 'LParen') params = parseParamList(p);
  p.skipNewlines();
  p.expect('LBrace', 'arg', "Missing function body in the function declaration. A body starts with '{'.");
  p.skipNewlines();

  // [CmdletBinding(...)] param( ... )   at the top of the body
  const save = p.lx.pos;
  const attrs = [];
  while (p.peek('expr').type === 'LBracket') {
    const open = p.next('expr');
    attrs.push(readBracketBody(p, open));
    p.skipNewlines();
  }
  if (isWord(p.peek('arg'), 'param')) {
    p.next('arg');
    params = parseParamList(p);
  } else {
    p.lx.pos = save; // it was an ordinary statement such as [int]$x
    attrs.length = 0;
  }
  const statements = p.parseStatements('RBrace');
  p.expect('RBrace', 'arg', "Missing closing '}' in statement block or type definition.");
  return { type: 'Function', name: nameTok.value, params: params || [], attrs, body: { type: 'Block', statements } };
}

/** ( [type]$Name = default, ... ) -> [{ name, type, mandatory, default }] */
function parseParamList(p) {
  p.expect('LParen', 'arg', "Missing '(' in the parameter list.");
  const params = [];
  for (;;) {
    p.skipNewlines();
    if (p.peek('arg').type === 'RParen') { p.next('arg'); break; }
    const param = { name: null, type: null, mandatory: false, default: undefined };
    while (p.peek('expr').type === 'LBracket') {
      const open = p.next('expr');
      const text = readBracketBody(p, open);
      if (/^parameter\b/i.test(text)) param.mandatory ||= /\bmandatory\b(?!\s*=\s*\$false)/i.test(text);
      else param.type = text;
      p.skipNewlines();
    }
    const v = p.expect('Variable', 'expr', 'Missing variable name in the parameter list.');
    param.name = v.name;
    if (p.peek('expr').type === 'Assign') { p.next('expr'); param.default = p.parseLogicalNoComma(); }
    params.push(param);
    p.skipNewlines();
    if (p.peek('arg').type === 'Comma') p.next('arg');
  }
  return params;
}

// ---------- try / catch / finally ----------

function parseTry(p) {
  p.next('arg');
  const body = parseBlock(p);
  const catches = [];
  let finallyBody = null;
  for (;;) {
    const save = p.lx.pos;
    p.skipNewlines();
    const t = p.peek('arg');
    if (isWord(t, 'catch')) {
      p.next('arg');
      const types = [];
      while (p.peek('expr').type === 'LBracket') {
        const open = p.next('expr');
        types.push(readBracketBody(p, open));
        if (p.peek('arg').type === 'Comma') p.next('arg');
      }
      catches.push({ types, body: parseBlock(p) });
      continue;
    }
    if (isWord(t, 'finally')) { p.next('arg'); finallyBody = parseBlock(p); break; }
    p.lx.pos = save;
    break;
  }
  if (catches.length === 0 && !finallyBody) {
    throw p.err('The Try statement is missing its Catch or Finally block.', p.peek('arg'));
  }
  return { type: 'Try', body, catches, finallyBody };
}
