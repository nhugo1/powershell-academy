import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newShell } from '../ps/load.js';
import { applySetup, createLog, recordRun, grade, passed } from '../../src/engine/grader.js';

function attempt(pbq, cmds) {
  const sh = newShell();
  applySetup(sh, pbq.setup);
  const log = createLog();
  for (const c of cmds) recordRun(log, sh.run(c));
  const ref = newShell();
  applySetup(ref, pbq.setup);
  return grade(pbq, sh, log, (c) => ref.run(c).text);
}

test('aliases count as the cmdlet; -WhatIf runs do not count as running', () => {
  const pbq = { checks: [{ kind: 'command', cmdlet: 'Stop-Service', params: { Name: 'Spooler' } }] };
  assert.ok(!passed(attempt(pbq, ['Stop-Service Spooler -WhatIf'])));
  assert.ok(passed(attempt(pbq, ['spsv Spooler'])));
});

test('forbid fails when the command ran', () => {
  const pbq = { checks: [{ kind: 'command', cmdlet: 'Remove-Item', forbid: true }] };
  assert.ok(passed(attempt(pbq, ['Get-ChildItem C:\\Temp'])));
  assert.ok(!passed(attempt(pbq, ['Remove-Item C:\\Temp\\cache.tmp'])));
});

test('file content, any output, contains', () => {
  const pbq = { checks: [
    { kind: 'state', path: 'C:\\Temp\\n.txt', contains: 'prn-01' },
    { kind: 'output', sameAs: 'Get-Service Spooler', any: true },
    { kind: 'output', contains: '26' },
  ] };
  assert.ok(passed(attempt(pbq, ["New-Item C:\\Temp\\n.txt -Value 'PRN-01 offline'", 'Get-Service Spooler', '(Get-Service).Count'])));
  assert.ok(!passed(attempt(pbq, ['Get-Service Spooler', '(Get-Service).Count'])));
});

// ---- "uses" check: what you typed uses an operator, method or cast ----
import { syntaxFacts } from '../../src/engine/grader.js';

test('syntaxFacts finds operators, methods and casts (lower case)', () => {
  const f = syntaxFacts("'.bmp' -in $types\n'A'.ToLower()\n[int]'3'");
  assert.ok(f.ops.has('-in'));
  assert.ok(f.methods.has('tolower'));
  assert.ok(f.casts.has('int'));
});

test('a "uses" check passes only if you typed the operator, not just the answer', () => {
  const check = (cmds) => {
    const sh = newShell();
    const log = createLog();
    for (const c of cmds) recordRun(log, sh.run(c), c);
    return passed(grade({ checks: [{ kind: 'uses', operator: ['-contains', '-in'] }] }, sh, log, () => ''));
  };
  assert.equal(check(["'a','b' -contains 'a'"]), true);
  assert.equal(check(["'a' -in 'a','b'"]), true);
  assert.equal(check(['$true']), false);
  assert.equal(check([]), false);
});
