// Running the statement keywords: if, loops, switch, try/catch, throw, return.
//
// The syntax tree comes from statements.js. Each statement adds its output to
// `out`, a list shared by the whole script (or function body), because in
// PowerShell every value a statement produces is output, not just `return`.
//
//   function Get-Two { 1; 2; return 3 }   ->   1, 2, 3

import { pushAll } from './util.js';
import { PSError, NeedsPrompt } from './errors.js';
import {
  ScriptBlock, PSHashtable, toStr, toBool, toNumber, psObject, isPSObject, HIDDEN, num,
} from './values.js';
import { scalarEquals, wildcardMatch, dotNetRegexToJs, arith } from './compare.js';
import { Scope } from './scope.js';
import { collapse } from './evaluator.js';

// break / continue / return travel up the JavaScript stack as these objects.
export class BreakSignal {}
export class ContinueSignal {}
export class ReturnSignal {}
export const isSignal = (e) => e instanceof BreakSignal || e instanceof ContinueSignal || e instanceof ReturnSignal;

/** Safety nets so an endless loop cannot freeze the phone. */
export const MAX_STEPS = 500000;

export function execStatements(ev, statements, out) {
  for (const st of statements) execStatement(ev, st, out);
}

function execBlock(ev, block, out) { execStatements(ev, block.statements, out); }

/** The value of a condition: an assignment gives the assigned value. */
function condValue(ev, st) {
  if (st.type === 'Assignment') return ev.assign(st);
  const items = [];
  execStatement(ev, st, items);
  return collapse(items);
}

/** Count one step; stop a script that has run too long (an endless loop, usually). */
function tick(ev) {
  if (++ev.steps > MAX_STEPS) {
    throw new PSError(`This script ran more than ${MAX_STEPS.toLocaleString('en-US')} steps, so the simulator stopped it. It may contain a loop that never ends. (Real PowerShell would keep running until you press Ctrl+C.)`, { sim: true });
  }
}

export function execStatement(ev, st, out) {
  tick(ev);
  switch (st.type) {
    case 'Assignment': case 'Pipeline': case 'Throw': case 'IncDec':
      try { return execSimple(ev, st, out); } catch (e) {
        // Remember where the error happened so the console can point at it.
        if (e instanceof PSError && !e.span && st.start !== undefined) e.span = { start: st.start, end: st.end };
        throw e;
      }
    default: return execOther(ev, st, out);
  }
}

function execSimple(ev, st, out) {
  switch (st.type) {
    case 'Assignment': ev.assign(st); return;
    case 'Pipeline': pushAll(out, ev.runPipeline(st, false)); return;
    case 'Throw': return execThrow(ev, st);
    case 'IncDec': {
      const cur = ev.evalExpr(st.target);
      ev.assign({ type: 'Assignment', op: '=', target: st.target, value: { type: 'Pipeline', elements: [{ type: 'ExprElement', text: '', expr: { type: 'Literal', value: arith(st.op[0], cur === null ? 0 : cur, num(1)) } }] } });
      return;
    }
    default: return undefined;
  }
}

function execOther(ev, st, out) {
  switch (st.type) {
    case 'Block': execBlock(ev, st, out); return;
    case 'If': {
      for (const c of st.clauses) {
        if (toBool(condValue(ev, c.cond))) { execBlock(ev, c.body, out); return; }
      }
      if (st.elseBody) execBlock(ev, st.elseBody, out);
      return;
    }
    case 'Foreach': return execForeach(ev, st, out);
    case 'For': return execFor(ev, st, out);
    case 'While': return execWhile(ev, st, out);
    case 'Switch': return execSwitch(ev, st, out);
    case 'Function':
      ev.shell.functions.set(st.name.toLowerCase(), { name: st.name, params: st.params, attrs: st.attrs, body: st.body });
      return;
    case 'Try': return execTry(ev, st, out);
    case 'Return':
      if (st.value) pushAll(out, ev.runPipeline(st.value, false));
      throw new ReturnSignal();
    case 'Break': throw new BreakSignal();
    case 'Continue': throw new ContinueSignal();
    default:
      throw new PSError(`The simulator does not run '${st.type}' statements.`, { sim: true });
  }
}

// ---------- loops ----------

/** Run a loop body. Returns 'break' when the loop should stop. */
function loopBody(ev, body, out) {
  tick(ev); // counts even when the body is empty:  for (;;) {}
  try {
    execBlock(ev, body, out);
  } catch (e) {
    if (e instanceof BreakSignal) return 'break';
    if (e instanceof ContinueSignal) return 'continue';
    throw e;
  }
  return null;
}

function execForeach(ev, st, out) {
  let items = ev.runPipeline(st.source, false);
  // foreach ($x in $null) runs zero times in PowerShell 3 and later.
  if (items.length === 1 && items[0] === null) items = [];
  for (const item of items) {
    ev.setVar(st.variable, item);
    if (loopBody(ev, st.body, out) === 'break') break;
  }
}

function execFor(ev, st, out) {
  if (st.init) execStatement(ev, st.init, out);
  while (st.cond ? toBool(condValue(ev, st.cond)) : true) {
    if (loopBody(ev, st.body, out) === 'break') break;
    if (st.iter) execStatement(ev, st.iter, out);
  }
}

function execWhile(ev, st, out) {
  const test = () => toBool(condValue(ev, st.cond)) !== st.until;
  if (st.doWhile) {
    do {
      if (loopBody(ev, st.body, out) === 'break') break;
    } while (test());
    return;
  }
  while (test()) {
    if (loopBody(ev, st.body, out) === 'break') break;
  }
}

// ---------- switch ----------

function execSwitch(ev, st, out) {
  const flags = new Set(st.flags.map((f) => f.replace(/^-/, '')));
  const cs = flags.has('casesensitive');
  const values = ev.runPipeline(st.value, false);
  const saved = ev.scope;
  try {
    for (const item of values) {
      ev.scope = new Scope(saved);
      ev.scope.setLocal('_', item);
      let matched = false;
      let skipToNextItem = false;
      for (const clause of st.clauses) {
        if (clause.label === null) continue;
        const label = ev.evalExpr(clause.label);
        let hit;
        if (label instanceof ScriptBlock) hit = toBool(collapse(ev.invokeScriptBlock(label, item)));
        else if (flags.has('regex')) hit = new RegExp(dotNetRegexToJs(toStr(label)), cs ? '' : 'i').test(toStr(item));
        else if (flags.has('wildcard')) hit = wildcardMatch(toStr(item), toStr(label), cs);
        else hit = scalarEquals(item, label, cs);
        if (!hit) continue;
        matched = true;
        try { execBlock(ev, clause.body, out); } catch (e) {
          if (e instanceof BreakSignal) return;
          if (e instanceof ContinueSignal) { skipToNextItem = true; break; }
          throw e;
        }
      }
      if (skipToNextItem) continue;
      const def = st.clauses.find((c) => c.label === null);
      if (!matched && def) {
        try { execBlock(ev, def.body, out); } catch (e) {
          if (e instanceof BreakSignal) return;
          if (!(e instanceof ContinueSignal)) throw e;
        }
      }
    }
  } finally {
    ev.scope = saved;
  }
}

// ---------- errors: throw / try / catch ----------

const RUNTIME = ['System.Management.Automation.RuntimeException', 'System.SystemException', 'System.Exception'];

/** .NET exception types of an error, most specific first (used by catch [Type]). */
export function exceptionChain(err) {
  const m = err.message || '';
  if (err.exceptionType) return [err.exceptionType, ...RUNTIME];
  if (err.category === 'ObjectNotFound' && /^Cannot find path/.test(m)) {
    return ['System.Management.Automation.ItemNotFoundException', 'System.Management.Automation.SessionStateException', ...RUNTIME];
  }
  if (/is not recognized as a name of a cmdlet/.test(m)) return ['System.Management.Automation.CommandNotFoundException', ...RUNTIME];
  if (/^Access to the path/.test(m) || err.category === 'PermissionDenied') return ['System.UnauthorizedAccessException', 'System.SystemException', 'System.Exception'];
  if (/^Cannot process argument transformation/.test(m)) {
    return ['System.Management.Automation.ParameterBindingArgumentTransformationException', 'System.Management.Automation.ParameterBindingException', ...RUNTIME];
  }
  if (err.category === 'InvalidArgument' && /^(Cannot (bind|process)|A parameter|A positional|Missing an argument|Parameter cannot)/.test(m)) {
    return ['System.Management.Automation.ParameterBindingException', ...RUNTIME];
  }
  return RUNTIME;
}

/**
 * What PowerShell reports for an error: FullyQualifiedErrorId, category, target.
 * Checked in pwsh 7.7.1 for the cases below; any other error gets the generic form
 * (see VERIFY.md, "Scripting in the simulator").
 */
function describeError(err, chain) {
  const m = err.message || '';
  const short = chain[0].split('.').pop();
  const path = /^Cannot find path '(.*)' because it does not exist\.$/.exec(m);
  if (path) {
    const cmd = (err.command || '').replace('-', '');
    return { id: `PathNotFound,Microsoft.PowerShell.Commands.${cmd}Command`, category: 'ObjectNotFound', target: path[1], reason: short, activity: err.command || '' };
  }
  if (err.reason === 'Exception') return { id: m, category: 'OperationStopped', target: m, reason: short, activity: '' };
  const cnf = /^The term '(.*)' is not recognized as a name of a cmdlet/.exec(m);
  if (cnf) return { id: 'CommandNotFoundException', category: 'ObjectNotFound', target: cnf[1], reason: short, activity: '' };
  if (/^Cannot process argument transformation on parameter/.test(m)) {
    return { id: `ParameterArgumentTransformationError,${err.command || ''}`, category: 'InvalidData', target: null, reason: short, activity: err.command || '' };
  }
  if (/^Cannot convert value ".*" to type "System\.Int32"\. Error: "The input string/.test(m)) {
    return { id: 'InvalidCastFromStringToInteger', category: 'InvalidArgument', target: null, reason: short, activity: '' };
  }
  if (m === 'You cannot call a method on a null-valued expression.') {
    return { id: 'InvokeMethodOnNull', category: 'InvalidOperation', target: null, reason: short, activity: '' };
  }
  return { id: short, category: err.category === 'NotSpecified' ? 'NotSpecified' : (err.category || 'NotSpecified'), target: null, reason: short, activity: err.command || '' };
}

/** The $_ inside a catch block: an ErrorRecord wrapping the exception. */
export function errorRecord(err) {
  const chain = exceptionChain(err);
  const d = describeError(err, chain);
  const exception = psObject([...chain, 'System.Object'], { Message: err.message, Source: null, HResult: -2146233087 },
    { ToString() { return `${chain[0]}: ${err.message}`; } });
  const target = d.target === null ? '' : d.target;
  const info = psObject(['System.Management.Automation.ErrorCategoryInfo', 'System.Object'], {
    Category: d.category, Activity: d.activity, Reason: d.reason, TargetName: target, TargetType: d.target === null ? '' : 'String',
  }, { ToString() { return `${d.category}: (${target}${d.target === null ? ':' : ':String'}) [${d.activity}], ${d.reason}`; } });
  return psObject(['System.Management.Automation.ErrorRecord', 'System.Object'], {
    Exception: exception,
    TargetObject: d.target,
    CategoryInfo: info,
    FullyQualifiedErrorId: d.id,
  }, { ToString() { return err.message; } }, { err });
}

function typeMatches(typeText, chain) {
  const t = typeText.toLowerCase().replace(/^system\./, '');
  return chain.some((full) => {
    const f = full.toLowerCase().replace(/^system\./, '');
    return f === t || f.split('.').pop() === t;
  });
}

function execThrow(ev, st) {
  if (!st.value) {
    if (ev.currentError) throw ev.currentError;
    throw new PSError('ScriptHalted', { reason: 'Exception' });
  }
  const v = collapse(ev.runPipeline(st.value, false));
  if (isPSObject(v) && v[HIDDEN]?.err) throw v[HIDDEN].err;
  const err = new PSError(toStr(v), { reason: 'Exception', category: 'OperationStopped' });
  err.scriptTerminating = true; // a throw ends the script unless a catch handles it
  throw err;
}

function execTry(ev, st, out) {
  try {
    execBlock(ev, st.body, out);
  } catch (e) {
    // Prompts, break/continue/return, and simulator limits are not PowerShell errors.
    if (!(e instanceof PSError) || e.sim || e instanceof NeedsPrompt) throw e;
    ev.recordError(e);
    const chain = exceptionChain(e);
    const clause = st.catches.find((c) => c.types.length === 0 || c.types.some((t) => typeMatches(t, chain)));
    if (!clause) throw e;
    const saved = ev.scope;
    const savedErr = ev.currentError;
    ev.scope = new Scope(saved);
    ev.scope.setLocal('_', errorRecord(e));
    ev.currentError = e;
    try { execBlock(ev, clause.body, out); } finally { ev.scope = saved; ev.currentError = savedErr; }
  } finally {
    if (st.finallyBody) execBlock(ev, st.finallyBody, out);
  }
}
