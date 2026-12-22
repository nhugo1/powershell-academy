import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from '../../src/ui/markdown.js';

test('markdown escapes HTML first', () => {
  assert.doesNotMatch(renderMarkdown('<img src=x onerror=alert(1)> **b**'), /<img/);
});

test('bullets and numbered lists', () => {
  assert.equal(renderMarkdown('1. a\n2. b'), '<ol><li>a</li><li>b</li></ol>');
  assert.equal(renderMarkdown('- a\n- b'), '<ul><li>a</li><li>b</li></ul>');
});

test('double backticks make a code span that can hold a backtick', async () => {
  const { renderMarkdown } = await import('../../src/ui/markdown.js');
  assert.ok(renderMarkdown('use `` `n `` for a new line').includes('<code>`n</code>'));
  assert.ok(renderMarkdown('two `a` and `b`').includes('<code>a</code> and <code>b</code>'));
});
