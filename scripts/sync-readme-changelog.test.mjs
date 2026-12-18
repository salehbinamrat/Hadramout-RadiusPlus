import test from 'node:test';
import assert from 'node:assert/strict';
import { renderEntries, updateReadme } from './sync-readme-changelog.mjs';
const a = '<!-- AUTO-CHANGELOG:START -->';
const b = '<!-- AUTO-CHANGELOG:END -->';
const current = '# Changelog\n\n## [Unreleased] — next\n\n- Arabic update\n\n## [1.1.0] - 2026-12-13\n\n- current\n\n---\n\n## [5.55.0] - 2026-12-13\n\n- historical fiber feature\n';
test('preserves current project releases but excludes inherited history', () => {
  const result = renderEntries(current);
  assert.match(result, /Unreleased/);
  assert.match(result, /1\.1\.0/);
  assert.doesNotMatch(result, /5\.55\.0|historical fiber/);
});
test('sync preserves content outside the generated section and is idempotent', () => {
  const original = 'before\n'+a+'\nold\n'+b+'\nafter\n';
  const result = updateReadme(original, renderEntries(current));
  assert.ok(result.startsWith('before\n'+a));
  assert.ok(result.endsWith(b+'\nafter\n'));
  assert.equal(updateReadme(result, renderEntries(current)), result);
});
test('rejects missing, reversed or duplicated markers', () => {
  for (const invalid of ['', a, b, b+a, a+a+b, a+b+b]) {
    assert.throws(() => updateReadme(invalid, 'entry'), /marker pair/);
  }
});
test('preserves CRLF checkout format and normalizes changelog lines', () => {
  const text = a+'\r\n'+b+'\r\n';
  const output = updateReadme(text, renderEntries(current.replace(/\n/g,'\r\n')));
  assert.equal(output.replace(/\r\n/g,'').includes('\n'), false);
  assert.equal(updateReadme(output, renderEntries(current)), output);
});
test('no version entries fail closed', () => assert.throws(() => renderEntries('# Empty'), /No version entries/));
