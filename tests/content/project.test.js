// The screenshot-filer project (section 14) must behave like real PowerShell.
// screenshot-filer.ps1 holds the functions taught in section 14 plus a test run.
// expected-pwsh-7.7.1-linux.txt is what real PowerShell 7.7.1 printed for the same
// script (run on Linux with path separators swapped; the dry-run folder path is
// shown as its Windows form). The simulator must print exactly the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newShell } from '../ps/load.js';

const dir = new URL('../golden/project/', import.meta.url).pathname;
const script = readFileSync(dir + 'screenshot-filer.ps1', 'utf8');
const expected = readFileSync(dir + 'expected-pwsh-7.7.1-linux.txt', 'utf8').trim().split('\n');

test('screenshot filer: the simulator matches real PowerShell 7.7.1', () => {
  const sh = newShell();
  const got = sh.run(script).text.split('\n').filter((l) => !l.startsWith('>>>'));
  assert.deepEqual(got.map((l) => l.trimEnd()).filter(Boolean), expected.map((l) => l.trimEnd()).filter(Boolean));
});

test('screenshot filer: the functions in the script appear in the lessons', () => {
  const sec = JSON.parse(readFileSync(new URL('../../content/section-14.json', import.meta.url), 'utf8'));
  const text = JSON.stringify(sec);
  for (const fn of ['Test-TicketNumber', 'New-TicketFolder', 'Get-ReadyFiles', 'Get-NextNumber', 'Move-Screenshots', 'Get-NextTicket']) {
    assert.ok(script.includes('function ' + fn), fn + ' is in the script');
    assert.ok(text.includes('function ' + fn), fn + ' is taught in section 14');
  }
});
