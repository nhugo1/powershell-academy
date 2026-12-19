// Compares the simulator with output captured from real PowerShell
// (tests/golden/out/linux-core-7.7.1, made by tests/golden/capture.ps1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { normalizeOutput } from '../../src/ps/format.js';
import { newShell } from './load.js';

const dir = new URL('../golden/', import.meta.url);
const cases = JSON.parse(readFileSync(new URL('cases.json', dir), 'utf8'));
const OUT = 'out/linux-core-7.7.1/';

function golden(id) {
  const f = new URL(OUT + id + '.txt', dir);
  if (!existsSync(f)) return null;
  return readFileSync(f, 'utf8').split('\n').slice(2).join('\n');
}

const squash = (s) => s.replace(/\s+/g, ' ').trim();

for (const c of cases) {
  if (c.sim === false) continue;
  test(`golden ${c.id}: ${c.cmd}`, () => {
    let expected = golden(c.id);
    assert.ok(expected !== null, 'no capture for this case');
    const sh = newShell();
    if (c.pre) sh.run(c.pre); // set-up the capture also ran first
    let r = sh.run(c.cmd);
    if (c.stdin) {
      assert.ok(r.prompt, 'expected a prompt');
      r = sh.run(c.cmd, { answers: [c.stdin] });
      // The capture starts with the echoed stdin line, and the console wraps
      // long prompt text, so compare with whitespace collapsed.
      expected = expected.replace(/^[^\n]*\n/, '');
      assert.equal(squash(r.text), squash(expected));
      return;
    }
    const actual = normalizeOutput(r.text);
    const exp = normalizeOutput(expected);
    if (c.compare === 'message') {
      // The golden run wraps the typed line in a harness prefix, so only the
      // message under "Line |" is comparable.
      const msg = (t) => squash(t.split('\n').filter((l) => /^ {5}\| ?\S/.test(l) && !/^ {5}\|\s+~/.test(l)).map((l) => l.replace(/^ {5}\| /, '')).join(' '));
      assert.equal(msg(actual), msg(exp));
    } else if (c.compare === 'lastLine') {
      assert.equal(actual.split('\n').pop(), exp.split('\n').pop());
    } else {
      assert.equal(actual, exp);
    }
  });
}
