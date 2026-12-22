// Grades a PBQ (help desk ticket) from what the learner did in its terminal.
// Pure logic, no DOM, unit tested in tests/engine/grader.test.js.
//
// Check kinds (content/section-NN.json, "checks"):
//   { kind: "state", service: "Spooler", status: "Running" }
//   { kind: "state", path: "C:\\Temp\\old", exists: false }
//   { kind: "state", cwd: "C:\\Temp" }
//   { kind: "state", path: "C:\\Temp\\a.txt", contains: "PRN-01" }   file text contains
//   { kind: "command", cmdlet: "Get-Service", params: { Name: "Spooler" } }
//       -> some command run used this cmdlet (aliases count) with these values
//   { kind: "command", cmdlet: "Remove-Item", params: { Recurse: true }, forbid: true }
//       -> fails if such a command ran (WhatIf runs do not count as running)
//   { kind: "output", sameAs: "Get-Service | Where-Object Status -eq Stopped" }
//       -> the learner's last error-free output equals what this command shows
//   { kind: "output", sameAs: "...", any: true }   -> ANY output during the attempt (multi-step bosses)
//   { kind: "output", contains: "26" }             -> the last output contains this text
//   { kind: "output", equals: "Failed\nDone" }     -> the last output is exactly this
// Script checks (sections 5 to 8, "Write the script"):
//   { kind: "syntax", has: ["If", "Foreach"] }     -> the script you ran uses these statements
//                                                     (If Foreach For While Switch Function Try Throw Return)
//   { kind: "defined", function: "Get-Greeting" }  -> you defined this function
//   { kind: "uses", operator: ["-contains", "-in"] }  -> what you typed uses ANY of these operators / methods / casts:
//   { kind: "uses", method: ["ToLower"] }              operator: -eq -in ...; method: .ToLower() ...; cast: [int] ...
//       (used by "Your turn" steps so a typed answer can't be the bare result, like  $false)
//   { kind: "call", run: "Get-Greeting Sam", equals: "Hello, Sam" }
//       -> run this AFTER your script, on your shell (your functions and variables), and compare the output
//   { kind: "typed", cmd: "Set-Service", params: { Name: "BITS", StartupType: "Automatic" }, has: ["x"] }
//        -> graded on the TEXT you typed, never run: for look-only commands the simulator cannot run.
//           cmd is the first word (any case); each param is "-Name value" (or just the value in order);
//           named: ["Id"] = this param may not be given by position; true means a switch; native programs use tokens: ["/force"]; has = substrings that must appear.
//   { kind: "variant", cases: [{ set: "$freeGB = 40", equals: "Disk OK" }, ...] }
//       -> set a variable, then run your last script again and compare. Checks that your
//          script works for other values too, not just the example in the ticket.
// Every check may have "label" (shown to the learner), "fail" (a specific message
// shown when this check is the one that is wrong, used by "Your turn" steps) and "optional".

import { getNode, fullPath, cloneMachine } from '../ps/machine.js';
import { parse } from '../ps/parser.js';
import { toStr } from '../ps/values.js';
import { normalizeOutput } from '../ps/format.js';

/** Apply a PBQ's starting state to a fresh shell. */
export function applySetup(sh, setup = {}) {
  for (const [name, status] of Object.entries(setup.services || {})) {
    const s = sh.machine.services.find((x) => x.Name.toLowerCase() === name.toLowerCase());
    if (!s) throw new Error('setup: unknown service ' + name);
    s.Status = status;
  }
  if (setup.cwd) sh.machine.cwd = setup.cwd;
  for (const line of setup.commands || []) {
    const r = sh.run(line);
    if (r.hadError) throw new Error(`setup command failed: ${line}\n${r.text}`);
  }
}

/** A log of one PBQ attempt: every command, its parsed structure, and outputs. */
export function createLog() {
  return { commands: [], lastOutput: null, outputs: [], scripts: [], lines: [] };
}

/** Statement types used in a script: a deep walk of the syntax tree. */
export function statementTypes(line) {
  const found = new Set();
  const walk = (n) => {
    if (Array.isArray(n)) n.forEach(walk);
    else if (n && typeof n === 'object') {
      if (typeof n.type === 'string') found.add(n.type);
      Object.values(n).forEach(walk);
    }
  };
  try { walk(parse(line)); } catch { /* a line with a syntax error is not recorded as a script */ }
  return found;
}

/** Operators, method names and casts used in a line (lower case), for "uses" checks. */
export function syntaxFacts(line) {
  const ops = new Set();
  const methods = new Set();
  const casts = new Set();
  const walk = (n) => {
    if (Array.isArray(n)) n.forEach(walk);
    else if (n && typeof n === 'object') {
      if (n.type === 'Binary' && typeof n.op === 'string') ops.add(n.op.toLowerCase());
      if (n.type === 'MethodCall' && typeof n.name === 'string') methods.add(n.name.toLowerCase());
      if (n.type === 'Cast' && typeof n.typeName === 'string') casts.add(n.typeName.toLowerCase().replace(/^\[|\]$/g, ''));
      Object.values(n).forEach(walk);
    }
  };
  try { walk(parse(line)); } catch { /* syntax errors are not recorded */ }
  return { ops, methods, casts };
}

const CONTROL = ['If', 'Foreach', 'For', 'While', 'Switch', 'Function', 'Try'];

export function recordRun(log, result, line = '') {
  if (line && !result.prompt) (log.lines ||= []).push(line);   // every typed line, even one the simulator cannot parse (for "typed" checks)
  for (const c of result.commands) log.commands.push(c);
  if (!result.hadError && !result.prompt) { log.lastOutput = result.text; log.outputs.push(result.text); }
  // Keep every line that ran without a syntax error, for the script checks.
  if (line && !result.parseError && !result.prompt) {
    log.scripts.push({ line, types: statementTypes(line), ...syntaxFacts(line), ok: !result.hadError });
  }
}

/** Run fn, then put the machine, variables and functions back as they were. */
function withSnapshot(sh, fn) {
  const m = cloneMachine(sh.machine);
  const vars = new Map(sh.evaluator.global.vars);
  const fns = new Map(sh.shell.functions);
  try { return fn(); } finally {
    sh.machine = m;
    sh.evaluator.global.vars = vars;
    sh.shell.functions = fns;
  }
}

const same = (a, b) => normalizeOutput(a).trim() === normalizeOutput(b).trim();

const sameValue = (actual, expected) => {
  if (expected === true) return actual === true;
  const list = Array.isArray(actual) ? actual : [actual];
  return list.some((a) => toStr(a).toLowerCase() === String(expected).toLowerCase());
};

function commandMatches(c, check) {
  if (c.name.toLowerCase() !== check.cmdlet.toLowerCase()) return false;
  for (const [k, v] of Object.entries(check.params || {})) {
    const key = Object.keys(c.params).find((p) => p.toLowerCase() === k.toLowerCase());
    if (!key || !sameValue(c.params[key], v)) return false;
  }
  return true;
}


/** Split a typed line into words, keeping quoted text together and dropping the quotes. */
function words(line) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(line))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** Does one typed line satisfy a "typed" check? Case never matters. */
export function typedMatches(original, ch) {
  const line = original.replace(/^\s*\$\w+\s*=\s*/, '');   // `$job = Start-Job ...`
  const w = words(line.trim());
  if (!w.length) return false;
  if (ch.cmd && w[0].toLowerCase() !== ch.cmd.toLowerCase()) return false;
  const rest = (ch.cmd ? w.slice(1) : w).map((x) => x.toLowerCase());
  const squash = (t) => t.replace(/["']/g, '').replace(/\s+/g, '').toLowerCase();
  const switches = new Set(Object.entries(ch.params || {}).filter(([, v]) => v === true).map(([k]) => '-' + k.toLowerCase()));
  // Words that are not the value of a "-name value" pair: positional values.
  const bare = rest.filter((x, j) => !x.startsWith('-') && !(j > 0 && rest[j - 1].startsWith('-') && !switches.has(rest[j - 1])));
  for (const [k, v] of Object.entries(ch.params || {})) {
    const i = rest.indexOf('-' + k.toLowerCase());
    if (v === true) { if (i < 0) return false; continue; }
    const want = String(v).toLowerCase();
    const named = i >= 0 && rest[i + 1] === want;
    const positional = !(ch.named || []).includes(k) && bare.includes(want);
    if (!named && !positional) return false;
  }
  for (const t of ch.tokens || []) if (!rest.includes(t.toLowerCase())) return false;
  const flat = squash(original);
  for (const h of ch.has || []) if (!flat.includes(squash(h))) return false;
  return true;
}

/**
 * Returns [{ label, ok, optional }] for every check.
 * reference(cmd) runs a command on a fresh copy of the starting machine and
 * returns its text (only needed for "output" checks).
 */
export function grade(pbq, sh, log, reference) {
  return pbq.checks.map((ch) => {
    let ok = false;
    if (ch.kind === 'state') {
      if (ch.service) {
        const s = sh.machine.services.find((x) => x.Name.toLowerCase() === ch.service.toLowerCase());
        ok = !!s && s.Status === ch.status;
      } else if (ch.path && ch.contains !== undefined) {
        const node = getNode(sh.machine, fullPath(sh.machine, ch.path));
        ok = !!node && node.type === 'file' && (node.content || []).join('\n').toLowerCase().includes(ch.contains.toLowerCase());
      } else if (ch.path) {
        ok = !!getNode(sh.machine, fullPath(sh.machine, ch.path)) === (ch.exists !== false);
      } else if (ch.cwd) {
        ok = sh.machine.cwd.toLowerCase() === ch.cwd.toLowerCase();
      }
    } else if (ch.kind === 'command') {
      // A -WhatIf run did not really run, unless the check asks for -WhatIf.
      const wantsWhatIf = Object.keys(ch.params || {}).some((k) => k.toLowerCase() === 'whatif');
      const runs = wantsWhatIf ? log.commands : log.commands.filter((c) => !c.params.WhatIf);
      const used = runs.some((c) => commandMatches(c, ch));
      ok = ch.forbid ? !used : used;
    } else if (ch.kind === 'typed') {
      ok = (log.lines || []).some((l) => typedMatches(l, ch));
    } else if (ch.kind === 'syntax') {
      const seen = new Set(log.scripts.flatMap((x) => [...x.types]));
      ok = ch.has.every((t) => seen.has(t));
    } else if (ch.kind === 'uses') {
      const seen = (key) => new Set(log.scripts.flatMap((x) => [...x[key]]));
      const anyOf = (list, set) => (list || []).some((v) => set.has(String(v).toLowerCase().replace(/^\[|\]$/g, '')));
      ok = (!ch.operator || anyOf(ch.operator, seen('ops')))
        && (!ch.method || anyOf(ch.method, seen('methods')))
        && (!ch.cast || anyOf(ch.cast, seen('casts')));
    } else if (ch.kind === 'defined') {
      ok = sh.shell.functions.has(ch.function.toLowerCase());
    } else if (ch.kind === 'call') {
      ok = withSnapshot(sh, () => same(sh.run(ch.run).text, ch.equals));
    } else if (ch.kind === 'variant') {
      // The last script you ran that used if / loops / switch / try / a function definition.
      const last = [...log.scripts].reverse().find((x) => x.ok && CONTROL.some((t) => x.types.has(t)));
      ok = !!last && ch.cases.every((c) => withSnapshot(sh, () => {
        if (c.set) sh.run(c.set);
        return same(sh.run(last.line).text, c.equals);
      }));
    } else if (ch.kind === 'output' && ch.equals !== undefined) {
      ok = log.lastOutput !== null && same(log.lastOutput, ch.equals);
    } else if (ch.kind === 'output' && ch.contains !== undefined) {
      ok = log.lastOutput !== null && log.lastOutput.toLowerCase().includes(ch.contains.toLowerCase());
    } else if (ch.kind === 'output') {
      const want = normalizeOutput(reference(ch.sameAs));
      const pool = ch.any ? log.outputs : log.lastOutput === null ? [] : [log.lastOutput];
      ok = pool.some((o) => normalizeOutput(o) === want);
    }
    return { label: ch.label || describe(ch), ok, optional: !!ch.optional, fail: ch.fail };
  });
}

export const passed = (results) => results.every((r) => r.ok || r.optional);

function describe(ch) {
  if (ch.kind === 'state' && ch.service) return `${ch.service} is ${ch.status}`;
  if (ch.kind === 'state' && ch.path && ch.contains !== undefined) return `${ch.path} contains "${ch.contains}"`;
  if (ch.kind === 'state' && ch.path) return `${ch.path} ${ch.exists === false ? 'is gone' : 'exists'}`;
  if (ch.kind === 'state' && ch.cwd) return `You are in ${ch.cwd}`;
  if (ch.kind === 'command') {
    const p = Object.entries(ch.params || {}).map(([k, v]) => (v === true ? `-${k}` : `-${k} ${v}`)).join(' ');
    return ch.forbid ? `Did not run ${ch.cmdlet} ${p}`.trim() : `Used ${ch.cmdlet} ${p}`.trim();
  }
  if (ch.kind === 'typed') return `You typed ${ch.cmd}`;
  if (ch.kind === 'syntax') return `Your script uses ${ch.has.join(' and ')}`;
  if (ch.kind === 'uses') return `You used ${[...(ch.operator || []), ...(ch.method || []).map((m) => '.' + m + '()'), ...(ch.cast || []).map((c) => '[' + c + ']')].join(' or ')}`;
  if (ch.kind === 'defined') return `You defined ${ch.function}`;
  if (ch.kind === 'call') return `${ch.run} gives the right result`;
  if (ch.kind === 'variant') return 'Your script also works for other values';
  if (ch.kind === 'output') return 'Your last command showed the right result';
  return 'Check';
}
