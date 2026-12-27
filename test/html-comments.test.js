import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';

const evidence = (lines, files = {}, check = 'link|anchor') => analyze({ 'README.md': lines.join('\n'), ...files }).findings
  .filter(finding => new RegExp(`^docs\\.(?:${check})`).test(finding.id))
  .flatMap(finding => finding.evidence);

const hidden = {
  'one line': ['<!-- [x](example.md) -->'],
  'several lines, with a blank one': ['<!--', '[x](example.md)', '', '[y](other.md)', '-->'],
  'the middle of a sentence': ['See <!-- [x](example.md) --> below.'],
  'a comment that contains a code fence': ['<!--', '```md', '[x](example.md)', '-->']
};

for (const [place, lines] of Object.entries(hidden)) {
  test(`links commented out in ${place} are skipped, and those after them are checked`, () => {
    assert.deepEqual(evidence([...lines, '[real](gone.md)']), [`README.md:${lines.length + 1}: gone.md -> gone.md`]);
  });
}

const literal = {
  'a code block': ['```html', '<!-- open', '```'],
  'inline code': ['Start it with `<!--`.'],
  'a sentence that never closes it': ['An arrow <!-- like this.'],
  'a sentence closed after a blank line': ['An arrow <!-- like this.', '']
};

for (const [place, lines] of Object.entries(literal)) {
  test(`a comment marker in ${place} does not hide the links after it`, () => {
    assert.deepEqual(evidence([...lines, '[real](gone.md)', '', 'End -->']), [`README.md:${lines.length + 1}: gone.md -> gone.md`]);
  });
}

test('an unclosed comment at the start of a line hides the rest of the file', () => {
  assert.deepEqual(evidence(['[real](gone.md)', '', '<!-- draft', '[x](example.md)']), ['README.md:1: gone.md -> gone.md']);
});

test('commented headings are not anchors, and a comment in a heading keeps its anchor', () => {
  assert.deepEqual(evidence([
    '<!--', '## Old', '-->', '', '## Usage <!-- omit in toc -->', '', '[a](#old) [b](#usage-)'
  ]), ['README.md:7: #old -> README.md#old']);
});

test('a docs page linked only from a comment is an orphan', () => {
  assert.deepEqual(evidence(['<!-- [guide](docs/guide.md) <a href="docs/guide.md">guide</a> -->'],
    { 'docs/guide.md': '# Guide' }, 'orphan'), ['docs/guide.md']);
});

test('many adjacent comments preserve the last visible link and its line', () => {
  const inline = 'text <!-- [hidden](hidden.md) --> '.repeat(10000);
  assert.deepEqual(evidence(['# Notes', inline + '[visible](gone.md)']), ['README.md:2: gone.md -> gone.md']);
});
