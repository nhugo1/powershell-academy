// Scripting in the simulator: if / loops / switch / functions / try-catch.
// Expected output was compared with real PowerShell 7.7.1 where a golden case
// exists (b05-*, b06-* in tests/golden/cases.json); the rest checks simulator rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newShell } from './load.js';

const run = (cmd, sh = newShell()) => sh.run(cmd).text;

test('if / elseif / else', () => {
  assert.equal(run('$c = 75\nif ($c -gt 90) { "Critical" } elseif ($c -gt 70) { "Warning" } else { "OK" }'), 'Warning');
  assert.equal(run('if ($false) { 1 }\nelse { 2 }'), '2');
});

test('loops and break/continue', () => {
  assert.equal(run('foreach ($n in 1..10) { if ($n -eq 4) { break }; $n }'), '1\n2\n3');
  assert.equal(run('foreach ($n in 1..5) { if ($n -eq 3) { continue }; $n }'), '1\n2\n4\n5');
  assert.equal(run('for ($i = 1; $i -le 3; $i++) { "Attempt $i" }'), 'Attempt 1\nAttempt 2\nAttempt 3');
  assert.equal(run('$t = 0\nwhile ($t -lt 3) { $t++ }\n"Tried $t times"'), 'Tried 3 times');
  assert.equal(run('$i = 0\ndo { $i++ } until ($i -ge 4)\n$i'), '4');
});

test('foreach over $null runs zero times', () => {
  assert.equal(run('foreach ($x in $null) { "never" }\n"done"'), 'done');
});

test('switch: default, wildcard, all matching clauses run', () => {
  assert.equal(run("switch (5) { 0 { 'Success' } 5 { 'Access denied' } default { 'Other' } }"), 'Access denied');
  assert.equal(run("switch -Wildcard ('PRN-01') { 'PRN-*' { 'Printer' } 'DC-*' { 'DC' } default { 'Unknown' } }"), 'Printer');
  assert.equal(run("switch (1) { 1 { 'a' } 1 { 'b' } }"), 'a\nb');
  assert.equal(run("switch (1) { 1 { 'a'; break } 1 { 'b' } }"), 'a');
});

test('assigning inside if () assigns and is truthy (a classic bug)', () => {
  assert.equal(run("$status = 'Stopped'\nif ($status = 'Running') { \"Status is $status\" }"), 'Status is Running');
});

test('functions: parameters, defaults, typed, positional, switch', () => {
  assert.equal(run("function Get-Greeting { param($Name) \"Hello, $Name\" }\nGet-Greeting -Name 'Sam'\nGet-Greeting Sam"), 'Hello, Sam\nHello, Sam');
  assert.equal(run('function T { param([int]$FreeGB = 20) $FreeGB -lt 15 }\nT\nT -FreeGB 10'), 'False\nTrue');
  assert.equal(run("function F { param([switch]$Force) if ($Force) { 'forced' } else { 'normal' } }\nF\nF -Force"), 'normal\nforced');
  assert.match(run("function T { param([int]$FreeGB) $FreeGB }\nT -FreeGB 'lots'"), /Cannot process argument transformation on parameter 'FreeGB'/);
});

test('a function returns everything it outputs, not just return', () => {
  assert.equal(run("function Get-Two { 'one'; 'two' }\n(Get-Two).Count"), '2');
  assert.equal(run("function S { 'checking...'; return 'OK' }\n$r = S\n$r"), 'checking...\nOK');
});

test('function scope: assignments stay inside, reads see the caller', () => {
  assert.equal(run('function Set-Count { $count = 5 }\nSet-Count\n"count is [$count]"'), 'count is []');
  assert.equal(run('$x = 3\nfunction Show { $x }\nShow'), '3');
  assert.equal(run('$x = 3\nfunction Chg { $x = 9 }\nChg\n$x'), '3');
});

test('calling a function before it is defined fails like PowerShell', () => {
  assert.match(run('Later\nfunction Later { 1 }'), /not recognized as a name of a cmdlet/);
});

test('ShouldProcess: -WhatIf in your own function (golden b06-whatif)', () => {
  const def = "function Remove-OldLog {\n  [CmdletBinding(SupportsShouldProcess)]\n  param($Path)\n  if ($PSCmdlet.ShouldProcess($Path, 'Delete log')) { \"Deleting $Path\" }\n}\n";
  assert.equal(run(def + "Remove-OldLog -Path 'C:\\Logs\\old.log' -WhatIf"), 'What if: Performing the operation "Delete log" on target "C:\\Logs\\old.log".');
  assert.equal(run(def + "Remove-OldLog -Path 'C:\\Logs\\old.log'"), 'Deleting C:\\Logs\\old.log');
});

test('mandatory parameter asks for a value (golden b06-mandatory-prompt)', () => {
  const sh = newShell();
  const cmd = 'function Get-Thing { param([Parameter(Mandatory)][string]$Name) "Got $Name" }\nGet-Thing';
  const r = sh.run(cmd);
  assert.equal(r.prompt.kind, 'text');
  assert.equal(r.prompt.label, 'Name: ');
  const r2 = sh.run(cmd, { answers: ['PRN-01'] });
  assert.equal(r2.text, '\ncmdlet Get-Thing at command pipeline position 1\nSupply values for the following parameters:\nName: PRN-01\nGot PRN-01');
});

test('try / catch / finally and throw', () => {
  assert.equal(run("try { throw 'boom' } catch { \"caught: $($_.Exception.Message)\" } finally { 'cleanup' }"), 'caught: boom\ncleanup');
  assert.equal(run("try { 'ok' } catch { 'bad' }"), 'ok');
  assert.equal(run("try { throw 'a' } catch [System.IO.IOException] { 'io' } catch { 'other' }"), 'other');
  assert.match(run("throw 'stop here'"), /^Exception: stop here/);
});

test('a runaway loop is stopped, not run forever', () => {
  const r = run('while ($true) { $x = 1 }');
  assert.match(r, /\[Simulator\].*steps/);
});

test('runaway recursion is stopped', () => {
  assert.match(run('function R { R }\nR'), /\[Simulator\].*call depth/);
});

test('errors after line 1 show the Line | form; line 1 stays short', () => {
  const r = run("function T { param([int]$F) $F }\nT -F 'lots'");
  assert.match(r, /^T:\s*\nLine \|\n\s+2 \|  T -F 'lots'\n\s+\|\s+~{6}\n/);
});

test('top-level break/return does not crash the shell', () => {
  assert.equal(run('"a"; return; "b"'), 'a');
});

test('casts', () => {
  assert.equal(run('[int]"42" + 1'), '43');
  assert.equal(run('[int]2.5\n[int]3.5'), '2\n4');
  assert.equal(run('[string]5 + 5'), '55');
  assert.match(run('[int]"abc"'), /Cannot convert value "abc" to type "System.Int32"/);
});

test('errors: catch by type, $Error, -ErrorVariable, -ErrorAction Stop ends the script', () => {
  assert.equal(run("try { Get-Item C:\\nope -ErrorAction Stop } catch [System.Management.Automation.ItemNotFoundException] { 'missing' }"), 'missing');
  assert.equal(run("Get-Item C:\\nope -ErrorAction SilentlyContinue\n$Error.Count"), '1');
  assert.equal(run("Get-Item C:\\nope -ErrorAction SilentlyContinue -ErrorVariable p\n$p.Count\n$p[0].Exception.Message"), "1\nCannot find path 'C:\\nope' because it does not exist.");
  assert.doesNotMatch(run("Get-Item C:\\nope -ErrorAction Stop\n'after'"), /after/);
  assert.match(run("Get-Item C:\\nope\n'after'"), /after/); // a non-terminating error does not stop the script
});

test('splatting a hashtable', () => {
  assert.equal(run("$p = @{ Name = 'PRN-01'; Status = 'Offline' }\nfunction Show { param($Name, $Status) \"$Name is $Status\" }\nShow @p"), 'PRN-01 is Offline');
  assert.equal(run("$p = @{ Path = 'C:\\Windows' }\nTest-Path @p"), 'True');
});

test('files and data: CSV, JSON, Out-File round trip', () => {
  const sh = newShell();
  sh.run("Set-Content C:\\ps-test\\u.csv -Value 'Name,Locked','Sam,False','Ana,True'");
  assert.equal(run("Import-Csv C:\\ps-test\\u.csv | Where-Object { $_.Locked -eq 'True' } | Select-Object -ExpandProperty Name", sh), 'Ana');
  assert.equal(run("'a','b' | ConvertTo-Json -Compress", sh), '["a","b"]');
  assert.equal(run("(('{\"a\":[1,2,3]}' | ConvertFrom-Json).a | Measure-Object -Sum).Sum", sh), '6');
  assert.equal(run("Join-Path 'C:\\ps-test\\' '\\x.txt'", sh), 'C:\\ps-test\\x.txt');
});

test('empty endless loops are stopped too', () => {
  for (const c of ['for (;;) {}', 'while ($true) { }', 'do { } while ($true)']) assert.match(run(c), /\[Simulator\].*steps/, c);
});

test('ErrorRecord details match pwsh 7.7.1 (FullyQualifiedErrorId, CategoryInfo, TargetObject)', () => {
  assert.equal(run("try { Get-Item C:\\nope -ErrorAction Stop } catch { $_.FullyQualifiedErrorId; $_.CategoryInfo.ToString(); $_.TargetObject }"),
    'PathNotFound,Microsoft.PowerShell.Commands.GetItemCommand\nObjectNotFound: (C:\\nope:String) [Get-Item], ItemNotFoundException\nC:\\nope');
  assert.equal(run("try { throw 'boom' } catch { $_.FullyQualifiedErrorId; $_.CategoryInfo.ToString() }"), 'boom\nOperationStopped: (boom:String) [], RuntimeException');
  assert.equal(run('try { nosuchcmd } catch { $_.FullyQualifiedErrorId }'), 'CommandNotFoundException');
});

test('division and ConvertFrom-Json dates behave like pwsh 7.7.1', () => {
  assert.equal(run('1/0'), 'RuntimeException: Attempted to divide by zero.');
  assert.equal(run('6/3'), '2');
  assert.equal(run("('{\"d\":\"2026-12-19T06:31:00\"}' | ConvertFrom-Json).d.Year"), '2026');
});
