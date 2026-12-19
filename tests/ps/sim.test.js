// Simulator behaviour that the golden captures cannot cover: machine state
// changes, prompts, variables, completion, simulator notes, stages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newShell } from './load.js';
import { getNode, fullPath } from '../../src/ps/machine.js';
import { netSort } from '../../src/ps/netsort.js';

const status = (sh, name) => sh.machine.services.find((s) => s.Name === name).Status;
const exists = (sh, p) => !!getNode(sh.machine, fullPath(sh.machine, p));

test('Stop-Service and Start-Service change the machine', () => {
  const sh = newShell();
  assert.equal(sh.run('Stop-Service Spooler').text, '');
  assert.equal(status(sh, 'Spooler'), 'Stopped');
  sh.run('Start-Service -Name spooler');
  assert.equal(status(sh, 'Spooler'), 'Running');
});

test('-WhatIf changes nothing and prints What if', () => {
  const sh = newShell();
  const r = sh.run('Stop-Service Spooler -WhatIf');
  assert.equal(r.text, 'What if: Performing the operation "Stop-Service" on target "Print Spooler (Spooler)".');
  assert.equal(status(sh, 'Spooler'), 'Running');
  sh.run('Remove-Item C:\\ps-test\\date.csv -WhatIf');
  assert.ok(exists(sh, 'C:\\ps-test\\date.csv'));
});

test('a service with running dependents needs -Force', () => {
  const sh = newShell();
  // Only RUNNING dependents block the stop (source: Service.cs HaveAllDependentServicesStopped).
  assert.equal(sh.run('Stop-Service LanmanWorkstation -WhatIf').text.startsWith('What if'), true);
  sh.run('Start-Service Netlogon');
  const r = sh.run('Stop-Service LanmanWorkstation');
  assert.match(r.text, /has dependent services/);
  assert.equal(status(sh, 'LanmanWorkstation'), 'Running');
  sh.run('Stop-Service LanmanWorkstation -Force');
  assert.equal(status(sh, 'LanmanWorkstation'), 'Stopped');
  assert.equal(status(sh, 'Netlogon'), 'Stopped');
});

test('a disabled service cannot start', () => {
  const sh = newShell();
  assert.match(sh.run('Start-Service RemoteRegistry').text, /cannot be started/);
});

test('pipeline input to Stop-Service', () => {
  const sh = newShell();
  sh.run("Get-Service | Where-Object Name -eq 'Spooler' | Stop-Service");
  assert.equal(status(sh, 'Spooler'), 'Stopped');
});

test('children prompt: N keeps the folder, Y removes it', () => {
  const sh = newShell();
  const cmd = 'Remove-Item C:\\ps-test\\archive';
  const first = sh.run(cmd);
  assert.ok(first.prompt);
  assert.ok(exists(sh, 'C:\\ps-test\\archive'), 'nothing happens before the answer');
  sh.run(cmd, { answers: ['N'] });
  assert.ok(exists(sh, 'C:\\ps-test\\archive'));
  sh.run(cmd, { answers: ['Y'] });
  assert.ok(!exists(sh, 'C:\\ps-test\\archive'));
});

test('-Recurse removes a folder without a prompt; -Confirm:$false does not skip the children prompt', () => {
  const sh = newShell();
  assert.ok(sh.run('Remove-Item C:\\ps-test\\archive -Confirm:$false').prompt);
  const r = sh.run('Remove-Item C:\\ps-test\\archive -Recurse');
  assert.equal(r.prompt, null);
  assert.ok(!exists(sh, 'C:\\ps-test\\archive'));
});

test('a read-only file needs -Force', () => {
  const sh = newShell();
  assert.notEqual(sh.run('Remove-Item C:\\ps-test\\readonly.txt').text, '');
  assert.ok(exists(sh, 'C:\\ps-test\\readonly.txt'));
  sh.run('Remove-Item C:\\ps-test\\readonly.txt -Force');
  assert.ok(!exists(sh, 'C:\\ps-test\\readonly.txt'));
});

test('New-Item, Set-Content, Get-Content round trip', () => {
  const sh = newShell();
  sh.run('Set-Location C:\\ps-test');
  sh.run("New-Item notes2.txt -ItemType File -Value 'hello'");
  assert.equal(sh.run('Get-Content .\\notes2.txt').text, 'hello');
  sh.run("Set-Content notes2.txt -Value 'a','b'");
  assert.equal(sh.run('Get-Content notes2.txt').text, 'a\nb');
  assert.equal(sh.run('(Get-Location).Path').text, 'C:\\ps-test');
});

test('variables persist between lines', () => {
  const sh = newShell();
  sh.run('$s = Get-Service Spooler');
  assert.equal(sh.run('$s.Status').text, 'Running');
  assert.equal(sh.run('"Name: $($s.Name)"').text, 'Name: Spooler');
  sh.run('$n = 5');
  sh.run('$n += 2');
  assert.equal(sh.run('$n * 2').text, '14');
});

test('aliases run their cmdlet; sc and gwmi explain themselves', () => {
  const sh = newShell();
  assert.equal(sh.run('gsv Spooler').text, sh.run('Get-Service Spooler').text);
  assert.match(sh.run('sc stop Spooler').text, /^\[Simulator\].*sc\.exe/);
  assert.match(sh.run('gwmi win32_bios').text, /5\.1 only/);
  assert.match(sh.run('ipconfig').text, /Windows program/);
  assert.match(sh.run('Get-ADUser jdoe').text, /real PowerShell command/);
  assert.match(sh.run('Get-Servce').text, /^Get-Servce: The term/);
});

test('prefix binding: static parameters before provider parameters', () => {
  const sh = newShell();
  // -Fil means -Filter (checked in pwsh 7.7.1), -Di means -Directory.
  assert.equal(sh.run('Get-ChildItem C:\\ps-test -Fil *.csv -Name').text, 'date.csv');
  assert.equal(sh.run('Get-ChildItem C:\\ps-test -Di -Name').text, 'archive');
});

test('stages and commands are recorded for the visualizer and grader', () => {
  const sh = newShell();
  const r = sh.run('Get-Service | Where-Object Status -eq Stopped | Select-Object -First 2');
  assert.equal(r.stages.length, 3);
  assert.equal(r.stages[0].objects.length, 26);
  assert.equal(r.stages[2].objects.length, 2);
  assert.deepEqual(r.commands.map((c) => c.name), ['Get-Service', 'Where-Object', 'Select-Object']);
});

test('reset restores the machine and clears variables', () => {
  const sh = newShell();
  sh.run('Stop-Service Spooler');
  sh.run('$x = 1');
  sh.reset();
  assert.equal(status(sh, 'Spooler'), 'Running');
  assert.equal(sh.run('$x').text, '');
});

test('helpful parse errors for operators from other languages', () => {
  const sh = newShell();
  const r = sh.run('1 == 1');
  assert.ok(r.parseError);
  assert.match(r.text, /assignment expression is not valid/); // real wording, golden b05-eqeq
});

test('Sort-Object -Stable keeps the input order for ties', () => {
  const sh = newShell();
  const r = sh.run('Get-Service | Sort-Object Status -Stable | Select-Object -First 2 -ExpandProperty Name');
  assert.equal(r.text, 'BITS\nFax');
});

test('netSort matches .NET for small and large arrays', () => {
  const a = [5, 3, 9, 1, 1, 7];
  assert.deepEqual(netSort(a, (x, y) => x - y), [1, 1, 3, 5, 7, 9]);
  const big = Array.from({ length: 200 }, (_, i) => (i * 7919) % 101);
  assert.deepEqual(netSort(big.slice(), (x, y) => x - y), big.slice().sort((x, y) => x - y));
});

test('tab completion', () => {
  const sh = newShell();
  assert.deepEqual(sh.complete('Get-Se').items, ['Get-Service']);
  assert.deepEqual(sh.complete('Get-Service -Na').items, ['-Name']);
  assert.deepEqual(sh.complete('gci Doc').items, ['.\\Documents\\']);
  assert.deepEqual(sh.complete('cd C:\\Pro').items, ["'C:\\Program Files\\'"]);
  assert.deepEqual(sh.complete('$ho').items, ['$home']);
});

test('Get-Help and Get-Command answer from the content files', () => {
  const sh = newShell();
  assert.match(sh.run('Get-Help Get-Service').text, /SYNOPSIS/);
  assert.match(sh.run('Get-Command -Noun Service').text, /Stop-Service/);
  assert.match(sh.run('Get-Service | Get-Member -MemberType Method').text, /Stop/);
});

test('implicit Get- prefix: "service" runs Get-Service', () => {
  const sh = newShell();
  assert.equal(sh.run('service Spooler').text, sh.run('Get-Service Spooler').text);
  assert.match(sh.run('childitem C:\\nope').text, /^Get-ChildItem: Cannot find path/);
});

test('Get-Command -Noun Service lists all real service cmdlets', () => {
  const sh = newShell();
  const t = sh.run('Get-Command -Noun Service').text;
  for (const n of ['New-Service', 'Set-Service', 'Suspend-Service', 'Get-Service']) assert.match(t, new RegExp(n));
  assert.doesNotMatch(t, /\[Simulator\]/);
  assert.match(sh.run('Get-Command -Verb Stop').text, /\[Simulator\]/);
});

test('Get-ChildItem -Recurse -Name prints paths relative to the start folder', () => {
  // Same order and format as real pwsh 7.7.1 (folders, then files, then each subfolder).
  const sh = newShell();
  assert.equal(sh.run('Get-ChildItem C:\\Temp -Recurse -Name').text, 'old\ncache.tmp\ninstall.log\nold\\a.tmp\nold\\b.tmp');
  assert.equal(sh.run('Get-ChildItem C:\\Temp -Recurse -Name -Filter *.tmp').text, 'cache.tmp\nold\\a.tmp\nold\\b.tmp');
});
