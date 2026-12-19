// Calling functions the learner defined with  function Name { param(...) ... }
//
// Binding order, simplified from PowerShell:
//   1. -Name value   (a unique prefix is enough; -Comp for -ComputerName)
//   2. leftover values fill the parameters in the order they were declared
//   3. anything not given gets its default (evaluated in the function's scope)
// A function runs in its OWN scope: assignments inside never change the
// caller's variables (see scope.js).

import { PSError, NeedsPrompt, MSG } from './errors.js';
import { toStr, toBool, psObject } from './values.js';
import { Scope } from './scope.js';
import { castValue, resolveType } from './convert.js';
import { execStatements, ReturnSignal, BreakSignal, ContinueSignal } from './control.js';

const MAX_DEPTH = 100;
const COMMON = ['Verbose', 'Debug', 'ErrorAction', 'WarningAction', 'InformationAction', 'ErrorVariable', 'WarningVariable', 'OutVariable', 'OutBuffer', 'PipelineVariable'];

export function lookupFunction(ev, name) {
  return ev.shell.functions.get(name.toLowerCase()) || null;
}

/** Find the declared parameter a typed name refers to (exact, then unique prefix). */
function resolveParam(fn, typed, extras) {
  const t = typed.toLowerCase();
  const names = [...fn.params.map((p) => p.name), ...extras];
  const exact = names.find((n) => n.toLowerCase() === t);
  if (exact) return exact;
  const matches = names.filter((n) => n.toLowerCase().startsWith(t));
  if (matches.length === 1) return matches[0];
  if (matches.length === 0) throw new PSError(MSG.paramNotFound(typed), { command: fn.name, category: 'InvalidArgument' });
  throw new PSError(MSG.ambiguous(typed, matches), { command: fn.name, category: 'InvalidArgument' });
}

const isSwitchType = (p) => p.type && /^switch$/i.test(p.type.trim());

export function invokeFunction(ev, fn, node, input) {
  if (ev.depth >= MAX_DEPTH) {
    throw new PSError(`The function call depth reached ${MAX_DEPTH}, so the simulator stopped it. A function that calls itself needs a way to stop. (Real PowerShell allows deeper recursion.)`, { sim: true });
  }
  const supportsShouldProcess = fn.attrs.some((a) => /supportsshouldprocess/i.test(a));
  const extras = [...COMMON, ...(supportsShouldProcess ? ['WhatIf', 'Confirm'] : [])];
  const values = new Map();      // declared name -> converted value
  const common = {};             // WhatIf, ErrorAction ...
  const positional = [];

  const bindOne = (param, raw, at) => {
    try {
      values.set(param.name, param.type ? castValue(param.type, raw) : raw);
    } catch (e) {
      if (e instanceof PSError && e.reason === 'InvalidArgument') {
        throw new PSError(`Cannot process argument transformation on parameter '${param.name}'. ${e.message}`,
          { command: fn.name, category: 'InvalidArgument', terminating: true, span: at && { start: at.start, end: at.end } });
      }
      throw e;
    }
  };

  const args = ev.expandSplats(node.args);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.kind !== 'param') { positional.push(ev.evalArgument(a.value)); continue; }
    const name = resolveParam(fn, a.name, extras);
    const param = fn.params.find((p) => p.name === name);
    if (!param) { // a common parameter: -WhatIf, -ErrorAction Stop ...
      if (a.value) common[name] = ev.evalArgument(a.value);
      else if (['WhatIf', 'Confirm', 'Verbose', 'Debug'].includes(name)) common[name] = true;
      else if (args[i + 1] && args[i + 1].kind !== 'param') { common[name] = ev.evalArgument(args[i + 1].value); i++; }
      else throw new PSError(MSG.missingArgument(name, 'System.String'), { command: fn.name, category: 'InvalidArgument' });
      continue;
    }
    if (values.has(param.name)) {
      throw new PSError(`Cannot bind parameter because parameter '${param.name}' is specified more than once. To provide multiple values to parameters that can accept multiple values, use the array syntax. For example, "-parameter value1,value2,value3".`, { command: fn.name, category: 'InvalidArgument' });
    }
    if (a.value) { bindOne(param, ev.evalArgument(a.value), a.value); continue; }
    if (isSwitchType(param)) { values.set(param.name, true); continue; }
    const next = args[i + 1];
    if (!next || next.kind === 'param') {
      throw new PSError(MSG.missingArgument(param.name, resolveType(param.type || '')?.full || 'System.Object'), { command: fn.name, category: 'InvalidArgument' });
    }
    bindOne(param, ev.evalArgument(next.value), next);
    i++;
  }

  // Leftover values go to the parameters not yet given, in declaration order.
  const free = fn.params.filter((p) => !values.has(p.name) && !isSwitchType(p));
  for (const v of positional) {
    const p = free.shift();
    if (!p) throw new PSError(MSG.positional(toStr(v)), { command: fn.name, category: 'InvalidArgument' });
    bindOne(p, v, null);
  }

  // The function's own scope: reads fall through to the caller, writes stay local.
  const saved = ev.scope;
  const scope = new Scope(saved, true);
  ev.scope = scope;
  ev.depth++;
  const out = [];
  let firstPrompt = true;
  try {
    for (const p of fn.params) {
      if (values.has(p.name)) { scope.setLocal(p.name, values.get(p.name)); continue; }
      if (isSwitchType(p)) { scope.setLocal(p.name, false); continue; }
      if (p.mandatory) {
        // PowerShell asks for the missing value at the prompt (golden b06-mandatory-prompt).
        scope.setLocal(p.name, askForValue(ev, fn, p, firstPrompt));
        firstPrompt = false;
        continue;
      }
      if (p.default !== undefined) {
        let v = ev.evalExpr(p.default);
        if (p.type) v = castValue(p.type, v);
        scope.setLocal(p.name, v);
      } else {
        scope.setLocal(p.name, p.type ? castValue(p.type, null) : null);
      }
    }
    scope.setLocal('input', input || []);
    if (supportsShouldProcess) scope.setLocal('PSCmdlet', makeCmdlet(ev, fn, common));
    try {
      execStatements(ev, fn.body.statements, out);
    } catch (e) {
      // return ends the function; a stray break/continue just ends it too.
      if (!(e instanceof ReturnSignal || e instanceof BreakSignal || e instanceof ContinueSignal)) throw e;
    }
  } finally {
    ev.scope = saved;
    ev.depth--;
  }
  return out;
}

/** Ask for a missing mandatory parameter. Answers come from ctx.answers; otherwise the terminal asks. */
function askForValue(ev, fn, p, first) {
  const ctx = ev.ctx;
  const lines = first ? [`cmdlet ${fn.name} at command pipeline position 1`, 'Supply values for the following parameters:'] : [];
  const label = `${p.name}: `;
  let answer;
  if (ctx.answers.length) {
    answer = ctx.answers.shift();
    ctx.events.push({ type: 'prompt', kind: 'text', lines, label, answer });
  } else {
    throw new NeedsPrompt({ kind: 'text', lines, label });
  }
  try {
    return p.type ? castValue(p.type, answer) : answer;
  } catch (e) {
    if (e instanceof PSError && e.reason === 'InvalidArgument') {
      throw new PSError(`Cannot process argument transformation on parameter '${p.name}'. ${e.message}`, { command: fn.name, category: 'InvalidArgument' });
    }
    throw e;
  }
}

/** $PSCmdlet, for functions with [CmdletBinding(SupportsShouldProcess)]. */
function makeCmdlet(ev, fn, common) {
  return psObject(['System.Management.Automation.PSScriptCmdlet', 'System.Object'], {}, {
    // $PSCmdlet.ShouldProcess('target', 'action')  ->  $true means "go ahead"
    ShouldProcess(target, action) {
      const what = action === undefined ? fn.name : toStr(action);
      if (toBool(common.WhatIf)) {
        ev.ctx.events.push({ type: 'host', text: ev.shell.strings.whatIf(what, toStr(target)) });
        return false;
      }
      return true;
    },
  });
}
