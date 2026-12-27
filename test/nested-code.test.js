import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';

const linkEvidence = lines => analyze({ 'README.md': lines.join('\n') }).findings
  .filter(finding => /^docs\.(?:link|anchor):/.test(finding.id))
  .flatMap(finding => finding.evidence);

const nested = {
  'a list item': ['1. Add a link:', '', '    ```md', '    [x](example.md)', '    ```'],
  'a nested list item': ['- a', '  - b', '', '      ~~~md', '      [x](example.md)', '      ~~~'],
  'the line of a bullet': ['- ```md', '  [x](example.md)', '  ```'],
  'a quote': ['> ```md', '> [x](example.md)', '> ```'],
  'a quote that ends before the fence is closed': ['> ```md', '> [x](example.md)', '']
};

for (const [place, lines] of Object.entries(nested)) {
  test(`links in a code block in ${place} are examples, and those after it are checked`, () => {
    const line = lines.length + 1;
    assert.deepEqual(linkEvidence([...lines, '[real](gone.md)']), [`README.md:${line}: gone.md -> gone.md`]);
  });
}

test('headings in a nested code block are not anchors, and those after it are', () => {
  assert.deepEqual(linkEvidence([
    '- ```md', '  # Example', '  ```', '', '# Real', '', '[a](#example) [b](#real)'
  ]), ['README.md:7: #example -> README.md#example']);
});

test('links in nested list items are still checked', () => {
  assert.deepEqual(linkEvidence(['- a', '    - [real](gone.md)']), ['README.md:2: gone.md -> gone.md']);
});
