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
// Every check may have "label" (shown to the learner) and "optional".

import { getNode, fullPath } from '../ps/machine.js';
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
  return { commands: [], lastOutput: null, outputs: [] };
}

export function recordRun(log, result) {
  for (const c of result.commands) log.commands.push(c);
  if (!result.hadError && !result.prompt) { log.lastOutput = result.text; log.outputs.push(result.text); }
}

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
    } else if (ch.kind === 'output' && ch.contains !== undefined) {
      ok = log.lastOutput !== null && log.lastOutput.toLowerCase().includes(ch.contains.toLowerCase());
    } else if (ch.kind === 'output') {
      const want = normalizeOutput(reference(ch.sameAs));
      const pool = ch.any ? log.outputs : log.lastOutput === null ? [] : [log.lastOutput];
      ok = pool.some((o) => normalizeOutput(o) === want);
    }
    return { label: ch.label || describe(ch), ok, optional: !!ch.optional };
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
  if (ch.kind === 'output') return 'Your last command showed the right result';
  return 'Check';
}
