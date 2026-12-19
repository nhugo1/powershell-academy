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
