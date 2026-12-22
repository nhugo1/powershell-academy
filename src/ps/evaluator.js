// The evaluator walks the AST and runs it.
//
// Pipelines run STAGE BY STAGE: each command receives the full list of
// objects from the previous stage, and every stage's output is kept for the
// pipeline visualizer. Real PowerShell streams objects one at a time; for
// the commands this simulator supports the end result is the same.

import { pushAll } from './util.js';
import {
  PSDouble, PSEnum, PSDate, PSHashtable, ScriptBlock, METHODS, TYPES, isPSObject, isNumber,
  toStr, toBool, toNumber, enumerate, num, psObject, makeEnum, formatDateCustom, shortDate,
  longDate, shortTime, dayName, typeNamesOf, HIDDEN,
} from './values.js';
import { getNode } from './machine.js';
import { compareOp, arith } from './compare.js';
import { PSError, NeedsPrompt, MSG } from './errors.js';
import { bindParameters } from './binder.js';
import { getProp } from './format.js';
import { toScriptBlock } from './parser.js';
import { Scope } from './scope.js';
import { execStatements, execStatement, isSignal, errorRecord } from './control.js';
import { castValue } from './convert.js';
import { formatOp, isType, asType } from './formatop.js';
import { callStatic } from './statics.js';
import { writeFile } from './cmdlets/data.js';
import { lookupFunction, invokeFunction } from './functions.js';

export class Evaluator {
  /**
   * shell: { machine, cmdlets: Map, aliases: Map, params, formatter, knownCmdlets, help }
   */
  constructor(shell) {
    this.shell = shell;
    this.global = new Scope();
    this.scope = this.global;
    this.halted = false;       // set when a top-level return/break ends the script
    this.steps = 0;            // statements run by the current command (loop guard)
    this.depth = 0;            // function call depth (recursion guard)
    this.currentError = null;  // the error a catch block is handling (for a bare `throw`)
    this.global.setLocal('ErrorActionPreference', 'Continue');
    this.errorList = [];       // $Error: newest first
  }

  /** Add an error to $Error (newest first, at most 256, like PowerShell's $MaximumErrorCount). */
  recordError(err) {
    this.errorList.unshift(errorRecord(err));
    if (this.errorList.length > 256) this.errorList.length = 256;
  }

  /** Splatting: replace  @name  arguments with the hashtable's parameters (or an array's values). */
  expandSplats(args) {
    if (!args.some((a) => a.kind === 'splat')) return args;
    const out = [];
    for (const a of args) {
      if (a.kind !== 'splat') { out.push(a); continue; }
      const v = this.getVar(a.name);
      if (v instanceof PSHashtable) {
        for (const [k, val] of v.entries()) out.push({ kind: 'param', name: String(k), value: { type: 'Literal', value: val }, start: a.start, end: a.end, text: '-' + k });
      } else {
        for (const val of enumerate(v)) out.push({ kind: 'arg', value: { type: 'Literal', value: val }, start: a.start, end: a.end, text: toStr(val) });
      }
    }
    return out;
  }

  // ---------------- variables ----------------
  getVar(name) {
    const n = name.toLowerCase();
    if (n === 'true') return true;
    if (n === 'false') return false;
    if (n === 'null') return null;
    if (n === 'psitem') return this.scope.get('_') ?? null;
    if (n === 'error') return this.errorList;
    if (n === 'home') return this.shell.machine.home;
    if (n === 'pwd') return this.shell.pathInfo();
    if (n.startsWith('env:')) return this.shell.envVar(name.slice(4));
    // $global:x and $script:x live in the top scope (a script run here is the top scope); $local:x is the current one
    const m = /^(global|script|local):(.+)$/.exec(n);
    const v = m ? (m[1] === 'local' ? this.scope : this.global).get(m[2]) : this.scope.get(n);
    return v === undefined ? null : v;
  }
  setVar(name, v) {
    const n = name.toLowerCase();
    if (n === 'null') return; // `$null = command` quietly throws the output away (checked in pwsh 7.7.1)
    if (['true', 'false'].includes(n)) throw new PSError(`Cannot overwrite variable ${name} because it is read-only or constant.`, { category: 'WriteError' });
    const m = /^(global|script|local):(.+)$/.exec(n);
    if (m) { (m[1] === 'local' ? this.scope : this.global).setLocal(m[2], v); return; }
    this.scope.set(n, v);
  }

  // ---------------- statements ----------------

  /**
   * Run one top-level statement for the terminal.
   * ctx collects host lines, errors, stages and commands run.
   */
  runStatement(st, ctx) {
    this.ctx = ctx;
    this.steps = 0;
    this.depth = 0;
    if (st.type === 'Pipeline') return this.runPipeline(st, true);
    const out = [];
    try {
      execStatement(this, st, out);
    } catch (e) {
      if (!isSignal(e)) throw e;
      this.halted = true; // a top-level return/break ends the whole script
    }
    return out;
  }

  /** Evaluate statements and collect all output (used by scriptblocks and $( )). */
  runStatements(statements) {
    const out = [];
    execStatements(this, statements, out);
    return out;
  }

  assign(st) {
    let value;
    const only = st.value.elements.length === 1 && st.value.elements[0].type === 'ExprElement' ? st.value.elements[0] : null;
    if (only) {
      // `$x = <expression>` keeps an array as an array, even with 0 or 1 items (real PowerShell:
      // `$p = 'a' -split '_'` is a String[]). Only command output is unrolled and collapsed.
      const v = this.evalExpr(only.expr);
      value = v === NO_OUTPUT ? null : v;
    } else {
      const items = this.runPipeline(st.value, false);
      value = items.length === 0 ? null : items.length === 1 ? items[0] : items;
    }
    if (st.op !== '=') {
      const cur = this.evalExpr(st.target);
      value = arith(st.op[0], cur, value);
    }
    const t = st.target;
    if (t.type === 'Variable') this.setVar(t.name, value);
    else if (t.type === 'Member') {
      const obj = this.evalExpr(t.target);
      if (isPSObject(obj)) {
        const key = Object.keys(obj).find((k) => k.toLowerCase() === t.name.toLowerCase()) || t.name;
        obj[key] = value;
        // A file's timestamps are written back to the file itself (like real FileInfo objects)
        const hid = obj[HIDDEN];
        if (hid?.kind === 'fs' && /^(LastWriteTime|CreationTime|LastAccessTime)$/i.test(key)) {
          const when = value instanceof PSDate ? value.d : new Date(toStr(value));
          const node = getNode(this.shell.machine, hid.path);
          if (node && !isNaN(when)) {
            if (/^LastWriteTime$/i.test(key)) node.lastWrite = when.toISOString();
            obj.LastWriteTime = obj.LastWriteTime instanceof PSDate && /^LastWriteTime$/i.test(key) ? new PSDate(when) : obj.LastWriteTime;
          }
        }
      } else if (obj instanceof PSHashtable) obj.set(t.name, value);
      else throw new PSError(`The property '${t.name}' cannot be found on this object. Verify that the property exists and can be set.`, { category: 'InvalidOperation' });
    } else if (t.type === 'Index') {
      const obj = this.evalExpr(t.target);
      const idx = this.evalExpr(t.index);
      if (Array.isArray(obj)) obj[toNumber(idx) < 0 ? obj.length + toNumber(idx) : toNumber(idx)] = value;
      else if (obj instanceof PSHashtable) obj.set(toStr(idx), value);
    }
    return value;
  }

  // ---------------- pipelines ----------------

  runPipeline(pl, record) {
    let current = [];
    const evStart = this.ctx ? this.ctx.events.length : 0;
    const stages = [];
    pl.elements.forEach((el, i) => {
      if (el.type === 'ExprElement') {
        const v = this.evalExpr(el.expr);
        // A pipeline enumerates arrays: each element is sent separately.
        // ($null is sent as one null item; the formatter shows nothing for it.)
        current = Array.isArray(v) ? v.slice() : v === NO_OUTPUT ? [] : [v];
      } else {
        current = this.invokeCommand(el, i === 0 ? null : current);
      }
      if (record) stages.push({ text: el.type === 'ExprElement' ? el.text : el.text, objects: current.slice() });
    });
    if (record && this.ctx) this.ctx.stages = stages;
    const files = (pl.elements[pl.elements.length - 1]?.redirects || []).filter((r) => r.target);
    return files.length ? this.applyFileRedirects(files, current, evStart) : current;
  }

  /** `> file`, `>> file`, `2> file`, `*> file`: send the output (or the errors) to a file instead of the screen. */
  applyFileRedirects(redirects, items, evStart) {
    const ctx = this.ctx;
    const api = { machine: this.shell.machine, writeError: (err) => ctx.events.push({ type: 'error', err }) };
    let out = items;
    for (const r of redirects) {
      const path = toStr(this.evalArgument(r.target));
      const append = r.op.endsWith('>>');
      const stream = r.op[0];
      if (stream === '2' || stream === '*') {
        const errs = ctx.events.slice(evStart).filter((e) => e.type === 'error');
        ctx.events.splice(evStart, ctx.events.length - evStart, ...ctx.events.slice(evStart).filter((e) => e.type !== 'error'));
        const lines = errs.flatMap((e) => this.shell.renderErrorText(e.err).split('\n'));
        if (stream === '*') lines.unshift(...this.shell.formatter.formatOutput(out).lines);
        if (stream === '2' || lines.length) writeFile(api, path, lines, { append });
        if (stream === '*') out = [];
      } else {
        writeFile(api, path, this.shell.formatter.formatOutput(out).lines, { append });
        out = [];
      }
    }
    return out;
  }

  /** Find a command by name or alias. */
  resolveCommand(name) {
    const lower = name.toLowerCase();
    const target = this.shell.aliases.get(lower) || name;
    let impl = this.shell.cmdlets.get(target.toLowerCase());
    // Implicit "Get-": if no command has this name, PowerShell tries Get-<name>
    // (docs: PSScriptAnalyzer AvoidUsingCmdletAliases; checked in pwsh 7.7.1:
    // "location" runs Get-Location). Real PowerShell first looks for a program
    // with that name on the PATH; the simulator has no programs.
    if (!impl && !lower.includes('-')) impl = this.shell.cmdlets.get('get-' + lower);
    return impl ? { impl, viaAlias: this.shell.aliases.has(lower) ? lower : null } : null;
  }

  invokeCommand(node, input) {
    const name = node.name;
    // A function the learner defined (an alias of the same name wins).
    if (!this.shell.aliases.has(name.toLowerCase())) {
      const fn = lookupFunction(this, name);
      if (fn) {
        this.ctx.commands.push({ name: fn.name, typed: name, params: {}, text: node.text, userFunction: true });
        return invokeFunction(this, fn, node, input);
      }
    }
    const found = this.resolveCommand(name);
    if (!found) throw this.shell.unknownCommandError(name);
    const { impl } = found;
    const meta = this.shell.params.cmdlets[impl.name];
    const { bound } = bindParameters(meta, this.shell.params, impl.name, this.expandSplats(node.args), (expr) => this.evalArgument(expr));

    // Parameters that exist in real PowerShell but the simulator does not model.
    const IGNORED = new Set(['Verbose', 'Debug', 'ErrorAction', 'ErrorVariable', 'WhatIf', 'Confirm', 'WarningAction', 'InformationAction', 'ProgressAction']);
    for (const p of Object.keys(bound)) {
      if (!IGNORED.has(p) && !impl.supports.includes(p)) {
        throw new PSError(`-${p} is a real parameter of ${impl.name}, but this simulator does not support it yet.`, { sim: true });
      }
    }

    const ctx = this.ctx;
    ctx.commands.push({ name: impl.name, typed: name, params: bound, text: node.text });

    // -ErrorAction (and $ErrorActionPreference)
    const ea = String(bound.ErrorAction ?? this.getVar('ErrorActionPreference') ?? 'Continue').toLowerCase();
    const captureHost = node.redirects.some((r) => /^[6*]>&1$/.test(r.op));
    const captureErr = node.redirects.some((r) => /^[2*]>&1$/.test(r.op));
    const extraOut = [];
    const collected = [];   // errors for -ErrorVariable

    let yesToAll = false;
    let noToAll = false;
    const api = {
      machine: this.shell.machine,
      shell: this.shell,
      evaluator: this,
      input,
      hasInput: input !== null,
      name: impl.name,
      verbose: !!bound.Verbose || toStr(this.getVar('VerbosePreference')).toLowerCase() === 'continue',
      writeHost: (text, noNewline = false) => { if (captureHost) extraOut.push(text); else ctx.events.push({ type: 'host', text, noNewline }); },
      writeError: (err) => {
        err.command ||= impl.name;
        err.span ||= { start: node.start, end: node.end };
        err.terminating = false;
        if (ea !== 'ignore') { this.recordError(err); collected.push(errorRecord(err)); }
        // -ErrorAction Stop throws: the statement only counts as failed if nothing catches it
        // (the shell marks it then), so a handled error does not make the run look failed.
        if (ea === 'stop') { err.terminating = true; err.scriptTerminating = true; throw err; }
        // a hidden error (SilentlyContinue / Ignore) is not a failed run: the rest of the output still counts
        if (ea === 'silentlycontinue' || ea === 'ignore') return;
        ctx.hadError = true;
        if (captureErr) extraOut.push(err.message);
        else ctx.events.push({ type: 'error', err });
      },
      /** -WhatIf / -Confirm handling. Returns true if the action should happen. */
      shouldProcess: (target, action) => {
        if (bound.WhatIf) {
          api.writeHost(this.shell.strings.whatIf(action, target));
          return false;
        }
        if (bound.Confirm === true) {
          if (yesToAll) return true;
          if (noToAll) return false;
          const a = api.prompt('Confirm', `Are you sure you want to perform this action?\nPerforming the operation "${action}" on target "${target}".`);
          if (a === 'A') yesToAll = true;
          if (a === 'L') noToAll = true;
          return a === 'Y' || a === 'A';
        }
        return true;
      },
      /** Ask a Yes/No question. In the terminal this pauses; see shell.js. */
      prompt: (caption, message) => {
        if (ctx.answers.length) {
          const a = ctx.answers.shift();
          ctx.events.push({ type: 'prompt', caption, message, answer: a });
          return a;
        }
        throw new NeedsPrompt({ caption, message, choices: this.shell.strings.promptChoices });
      },
      invoke: (sb, item, extra = {}) => this.invokeScriptBlock(sb, item, extra),
      /** A remark from the simulator (shown in yellow, not an error). */
      note: (text) => ctx.events.push({ type: 'note', text: '[Simulator] ' + text }),
    };
    try {
      const out = impl.run(api, bound) || [];
      return [...out, ...extraOut];
    } finally {
      // -ErrorVariable name  replaces the variable;  -ErrorVariable +name  adds to it.
      if (bound.ErrorVariable) {
        const raw = String(bound.ErrorVariable);
        const append = raw.startsWith('+');
        const name = append ? raw.slice(1) : raw;
        const prev = append ? enumerate(this.getVar(name)) : [];
        this.setVar(name, [...prev, ...collected]);
      }
    }
  }

  /** Run a script block with $_ set to `item`. Returns its output list. */
  invokeScriptBlock(sb, item, extra = {}) {
    const saved = this.scope;
    this.scope = new Scope(saved);
    this.scope.setLocal('_', item);
    for (const [k, v] of Object.entries(extra)) this.scope.setLocal(k, v);
    try {
      return this.runStatements(sb.ast.statements);
    } finally {
      this.scope = saved;
    }
  }

  /** Arguments in argument mode: bare words are strings. */
  evalArgument(expr) {
    return this.evalExpr(expr);
  }

  // ---------------- expressions ----------------

  evalExpr(node) {
    switch (node.type) {
      case 'Literal': return node.value;
      case 'ExpandableString':
        return node.parts.map((p) => {
          if (typeof p === 'string') return p;
          if (p.type === 'Variable') return toStr(this.getVar(p.name));
          const out = this.runStatements(p.statements);
          return out.map(toStr).join(' ');
        }).join('');
      case 'Variable': return this.getVar(node.name);
      case 'Cast': return castValue(node.typeName, this.evalExpr(node.operand));
      case 'Static': {
        const args = node.args ? node.args.map((a) => this.evalExpr(a)) : null;
        try { return callStatic(node.typeName, node.member, args, { machine: this.shell.machine, now: () => new Date() }); } catch (e) {
          if (e instanceof PSError && !e.span && node.start !== undefined) e.span = { start: node.start, end: node.end };
          throw e;
        }
      }
      case 'TypeLit': return { typeLiteral: node.typeName };
      case 'Member': return this.getMember(this.evalExpr(node.target), node.name);
      case 'MethodCall': {
        const target = this.evalExpr(node.target);
        const args = node.args.map((a) => this.evalExpr(a));
        try { return this.callMethod(target, node.name, args); } catch (e) {
          // PowerShell underlines the whole call, e.g. $x.ToLower()
          if (e instanceof PSError && !e.span && node.start !== undefined) e.span = { start: node.start, end: node.end };
          throw e;
        }
      }
      case 'Index': return this.getIndex(this.evalExpr(node.target), this.evalExpr(node.index));
      case 'Unary': return this.evalUnary(node);
      case 'Binary': return this.evalBinary(node);
      case 'Range': {
        const from = this.evalExpr(node.from);
        const to = this.evalExpr(node.to);
        // PowerShell 7: 'a'..'c' gives the characters a, b, c (golden: vf-range-char).
        if (typeof from === 'string' && typeof to === 'string' && from.length === 1 && to.length === 1 && Number.isNaN(toNumber(from)) && Number.isNaN(toNumber(to))) {
          const s = from.charCodeAt(0);
          const e = to.charCodeAt(0);
          const d = s <= e ? 1 : -1;
          const chars = [];
          for (let i = s; d > 0 ? i <= e : i >= e; i += d) chars.push(String.fromCharCode(i));
          return chars;
        }
        const a = toNumber(from);
        const b = toNumber(to);
        if (Number.isNaN(a) || Number.isNaN(b)) {
          // golden: vf-range-bad
          const badSide = Number.isNaN(a) ? from : to;
          throw new PSError(`The input string '${toStr(badSide)}' was not in a correct format.`, { category: 'InvalidOperation', reason: 'OperationStopped' });
        }
        // Not a PowerShell limit: a phone can't hold millions of results.
        if (Math.abs(Math.round(b) - Math.round(a)) + 1 > 1000000) {
          throw new PSError('Ranges are limited to 1,000,000 numbers in this app. Real PowerShell would run it.', { sim: true });
        }
        const out = [];
        const step = a <= b ? 1 : -1;
        for (let i = Math.round(a); step > 0 ? i <= Math.round(b) : i >= Math.round(b); i += step) out.push(i);
        return out;
      }
      case 'ArrayLiteral': return node.items.map((i) => this.evalExpr(i));
      case 'Paren': {
        const st = node.statement;
        if (st.type === 'Assignment') return this.assign(st);
        // ( expression ) keeps an array an array: ('a' -split '_')[-1] is 'a', not its last letter
        if (st.type === 'Pipeline' && st.elements.length === 1 && st.elements[0].type === 'ExprElement') {
          const v = this.evalExpr(st.elements[0].expr);
          return v === NO_OUTPUT ? null : v;
        }
        return collapse(this.runPipeline(st, false));
      }
      case 'SubExpression': return collapse(this.runStatements(node.statements));
      case 'ArrayExpression': return this.runStatements(node.statements);
      case 'Hashtable': {
        const h = new PSHashtable();
        for (const e of node.entries) {
          const v = e.value.type === 'Assignment' ? this.assign(e.value) : collapse(this.runPipeline(e.value, false));
          h.set(e.key, v);
        }
        return h;
      }
      case 'ScriptBlockExpr': return toScriptBlock(node);
      default: throw new PSError(`Unsupported expression (${node.type}).`, { sim: true });
    }
  }

  evalUnary(node) {
    const v = this.evalExpr(node.operand);
    switch (node.op) {
      case '-not': return !toBool(v);
      case '-': return arith('-', 0, v);
      case '+': return arith('+', 0, v);
      case '-join': return enumerate(v).map(toStr).join('');
      case '-split': return toStr(v).trim().split(/\s+/);
      default: throw new PSError(`Unsupported operator ${node.op}.`, { sim: true });
    }
  }

  evalBinary(node) {
    const op = node.op;
    if (op === '-and') return toBool(this.evalExpr(node.left)) && toBool(this.evalExpr(node.right));
    if (op === '-or') return toBool(this.evalExpr(node.left)) || toBool(this.evalExpr(node.right));
    const l = this.evalExpr(node.left);
    const r = this.evalExpr(node.right);
    if (op === '-xor') return toBool(l) !== toBool(r);
    if (['+', '-', '*', '/', '%'].includes(op)) return arith(op, l, r);
    const base = op.replace(/^-[ci]/, '-');
    if (base === '-replace') {
      const [pat, rep = ''] = Array.isArray(r) ? r : [r];
      const rx = new RegExp(toStr(pat), op.startsWith('-c') ? 'g' : 'gi');
      const one = (s) => toStr(s).replace(rx, toStr(rep).replace(/\$(\d)/g, '$$$1'));
      return Array.isArray(l) ? l.map(one) : one(l);
    }
    if (base === '-split') return enumerate(l).flatMap((s) => toStr(s).split(new RegExp(toStr(r), op.startsWith('-c') ? '' : 'i')));
    if (op === '-join') return enumerate(l).map(toStr).join(toStr(r));
    if (op === '-is' || op === '-isnot' || op === '-as') {
      if (!r || !r.typeLiteral) throw new PSError(`${op} needs a type like [string] on its right.`, { sim: true });
      if (op === '-as') return asType(r.typeLiteral, l);
      return isType(r.typeLiteral, l) === (op === '-is');
    }
    if (op === '-f') return formatOp(l, r);
    return compareOp(op, l, r, this);
  }

  getIndex(target, idx) {
    if (target === null || target === undefined) {
      throw new PSError('Cannot index into a null array.', { category: 'InvalidOperation' });
    }
    if (target instanceof PSHashtable) return target.get(toStr(idx)) ?? null;
    if (Array.isArray(idx)) return idx.map((i) => this.getIndex(target, i));
    const list = typeof target === 'string' ? [...target] : Array.isArray(target) ? target : [target];
    let i = toNumber(idx);
    if (i < 0) i += list.length;
    return i >= 0 && i < list.length ? list[i] : null;
  }

  getMember(target, name) {
    const n = name.toLowerCase();
    if (target === null || target === undefined) return null;
    if (Array.isArray(target)) {
      if (n === 'count' || n === 'length' || n === 'longlength') return target.length;
      // Member enumeration: (Get-Service).Name gives every service's Name.
      const out = [];
      for (const item of target) {
        const v = this.getMember(item, name);
        if (v !== null && v !== undefined) pushAll(out, (Array.isArray(v) ? v : [v]));
      }
      return out.length === 0 ? null : out.length === 1 ? out[0] : out;
    }
    if (typeof target === 'string') return n === 'length' ? target.length : n === 'count' ? 1 : null; // .Count on a single value is 1
    if (target instanceof PSDate) {
      const d = target.d;
      const map = {
        year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), hour: d.getHours(), minute: d.getMinutes(),
        second: d.getSeconds(), millisecond: d.getMilliseconds(), dayofweek: makeEnum('System.DayOfWeek', dayName(d)),
        date: new PSDate(new Date(d.getFullYear(), d.getMonth(), d.getDate())),
        dayofyear: Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000),
      };
      return n in map ? map[n] : null;
    }
    if (target instanceof PSEnum) return n === 'value__' ? target.value : null;
    if (target instanceof PSHashtable) {
      if (n === 'count') return target.entries().length;
      if (n === 'keys') return target.entries().map((e) => e[0]);
      if (n === 'values') return target.entries().map((e) => e[1]);
      return target.get(name) ?? null;
    }
    if (isPSObject(target)) {
      const v = getProp(target, name);
      return v === undefined ? (n === 'count' ? 1 : null) : v;
    }
    if (n === 'count' || n === 'length') return 1;
    return null;
  }

  callMethod(target, name, args) {
    const n = name.toLowerCase();
    const s = toStr;
    if (target === null || target === undefined) {
      throw new PSError("You cannot call a method on a null-valued expression.", { category: 'InvalidOperation', reason: 'InvalidOperation' });
    }
    if (n === 'tostring' && args.length === 0) return toStr(target);
    if (n === 'gettype') return typeInfo(target);
    if (n === 'equals') return toStr(target) === toStr(args[0]);
    if (typeof target === 'string') {
      const t = target;
      switch (n) {
        case 'toupper': return t.toUpperCase();
        case 'tolower': return t.toLowerCase();
        case 'trim': return args.length ? trimChars(t, s(args[0]), 'both') : t.trim();
        case 'trimstart': return args.length ? trimChars(t, s(args[0]), 'start') : t.trimStart();
        case 'trimend': return args.length ? trimChars(t, s(args[0]), 'end') : t.trimEnd();
        case 'replace': return t.split(s(args[0])).join(s(args[1] ?? '')); // literal, case-sensitive
        case 'split': return args.length ? t.split(new RegExp('[' + s(args[0]).replace(/[\]\\^-]/g, '\\$&') + ']')) : t.split(/\s/);
        case 'contains': return t.includes(s(args[0]));        // case-sensitive (.NET)
        case 'startswith': return t.startsWith(s(args[0]));
        case 'endswith': return t.endsWith(s(args[0]));
        case 'indexof': return t.indexOf(s(args[0]));
        case 'substring': return args.length > 1 ? t.substr(toNumber(args[0]), toNumber(args[1])) : t.substring(toNumber(args[0]));
        case 'padleft': return t.padStart(toNumber(args[0]), args[1] ? s(args[1]) : ' ');
        case 'padright': return t.padEnd(toNumber(args[0]), args[1] ? s(args[1]) : ' ');
        case 'insert': return t.slice(0, toNumber(args[0])) + s(args[1]) + t.slice(toNumber(args[0]));
        default: break;
      }
    }
    if (target instanceof PSDate) {
      const d = new Date(target.d);
      const add = (fn) => { fn(d); return new PSDate(d); };
      switch (n) {
        case 'adddays': return add((x) => x.setTime(x.getTime() + toNumber(args[0]) * 86400000));
        case 'addhours': return add((x) => x.setTime(x.getTime() + toNumber(args[0]) * 3600000));
        case 'addseconds': return add((x) => x.setTime(x.getTime() + toNumber(args[0]) * 1000));
        case 'addminutes': return add((x) => x.setTime(x.getTime() + toNumber(args[0]) * 60000));
        case 'addmonths': return add((x) => x.setMonth(x.getMonth() + toNumber(args[0])));
        case 'addyears': return add((x) => x.setFullYear(x.getFullYear() + toNumber(args[0])));
        case 'tostring': return formatDateCustom(target.d, s(args[0]));
        case 'toshortdatestring': return shortDate(target.d);
        case 'tolongdatestring': return longDate(target.d);
        case 'toshorttimestring': return shortTime(target.d);
        default: break;
      }
    }
    if (Array.isArray(target)) {
      if (n === 'where' && args[0] instanceof ScriptBlock) return target.filter((x) => toBool(collapse(this.invokeScriptBlock(args[0], x))));
      if (n === 'foreach' && args[0] instanceof ScriptBlock) return target.flatMap((x) => this.invokeScriptBlock(args[0], x));
      if (n === 'contains') return target.some((x) => toStr(x) === toStr(args[0]));
    }
    if (isPSObject(target) && target[METHODS]) {
      const key = Object.keys(target[METHODS]).find((k) => k.toLowerCase() === n);
      if (key) {
        const r = target[METHODS][key].apply(target, args);
        return r === undefined ? NO_OUTPUT : r;
      }
    }
    throw new PSError(`Method invocation failed because [${typeNamesOf(target)[0]}] does not contain a method named '${name}'.`, { category: 'InvalidOperation' });
  }
}

/** A method that returns nothing (void). */
export const NO_OUTPUT = Symbol('void');

/** Pipeline results become a value: none -> $null, one -> itself, more -> array. */
export function collapse(items) {
  const list = items.filter((x) => x !== NO_OUTPUT);
  return list.length === 0 ? null : list.length === 1 ? list[0] : list;
}

function trimChars(t, chars, where) {
  let a = 0;
  let b = t.length;
  if (where !== 'end') while (a < b && chars.includes(t[a])) a++;
  if (where !== 'start') while (b > a && chars.includes(t[b - 1])) b--;
  return t.slice(a, b);
}

function typeInfo(v) {
  const full = typeNamesOf(v)[0] || 'System.Object';
  const name = full.split('.').pop();
  const base = typeNamesOf(v)[1] || 'System.Object';
  return psObject(['System.RuntimeType', 'System.Object'], { IsPublic: true, IsSerial: true, Name: name, BaseType: base }, { ToString() { return full; } }, { fullName: full });
}

export { PSDouble, isNumber, num };
