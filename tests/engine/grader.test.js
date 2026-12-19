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
