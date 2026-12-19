// Content checks: every section listed in index.json exists and has the
// required shape; every step has a source or a verify flag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = new URL('../../content/', import.meta.url).pathname;
const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
const sections = index.sections.map((e) => ({ entry: e, data: JSON.parse(readFileSync(join(dir, e.file), 'utf8')) }));

test('index lists parts and sections', () => {
  assert.ok(index.parts.length >= 1);
  assert.ok(index.sections.length >= 1);
});

test('each section file matches its index entry and has lessons', () => {
  const partIds = new Set(index.parts.map((p) => p.id));
  for (const { entry, data } of sections) {
    assert.equal(data.id, entry.id);
    assert.ok(partIds.has(data.part), `${data.id}: unknown part ${data.part}`);
    assert.equal(typeof data.title, 'string');
    assert.ok(Array.isArray(data.lessons) && data.lessons.length > 0, data.id);
  }
});

test('ids are unique across all content', () => {
  const seen = new Set();
  for (const { data } of sections) {
    for (const l of data.lessons) {
      assert.ok(!seen.has(l.id), 'duplicate id ' + l.id);
      seen.add(l.id);
    }
  }
});

test('every step has a source or "verify": true', () => {
  for (const { data } of sections) {
    for (const l of data.lessons) {
      l.steps.forEach((s, i) => {
        assert.ok(s.source || s.verify === true, `${l.id} step ${i + 1} has neither source nor verify`);
      });
    }
  }
});
