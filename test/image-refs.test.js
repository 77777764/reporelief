import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { analyze as browserAnalyze } from '../docs/analyze.js';

const images = [
  'docs/assets/logo.png',
  'docs/assets/screenshot.webp',
  'assets/space name.png'
];

const report = (text, extra = {}, config = {}) => analyze({
  'README.md': text,
  '.reporeliefrc.json': JSON.stringify(config),
  ...Object.fromEntries(images.map(path => [path, ''])),
  ...extra
});

const missing = text =>
  report(text).findings.filter(f => f.id.startsWith('docs.link')).flatMap(f => f.evidence);

test('reports missing Markdown and HTML image references with their line', () => {
  for (const [text, line, destination] of [
    ['# Title\n\n![Logo](docs/assets/gone.png)', 3, 'docs/assets/gone.png'],
    ['<img src="docs/assets/gone.png" alt="Logo">', 1, 'docs/assets/gone.png'],
    ["[![Badge](docs/assets/gone.svg)](docs/assets/logo.png)", 1, 'docs/assets/gone.svg'],
    ['<img alt="Logo" src=\'docs/assets/gone.png\'>', 1, 'docs/assets/gone.png'],
    ['<IMG SRC=docs/assets/gone.png>', 1, 'docs/assets/gone.png'],
    ['- <img src="./assets/gone.png" width="120">', 1, './assets/gone.png']
  ]) {
    assert.deepEqual(missing(text), [`README.md:${line}: ${destination} -> ${destination.replace(/^\.\//, '')}`], text);
  }
});

test('accepts images that exist, including names with spaces', () => {
  for (const text of [
    '![Logo](docs/assets/logo.png)',
    '![Shot](docs/assets/screenshot.webp "Preview")',
    '![Shot](<assets/space name.png>)',
    '<img src="docs/assets/logo.png" alt="Logo">',
    '<img alt="Shot" src=\'docs/assets/screenshot.webp\' />',
    '<img src=docs/assets/logo.png>',
    '<img src="assets/space%20name.png">'
  ]) assert.deepEqual(missing(text), [], text);
});

test('skips external, root-relative and inline data image URLs', () => {
  for (const text of [
    '![CI](https://github.com/owner/repo/actions/workflows/ci.yml/badge.svg)',
    '<img src="http://example.com/badge.svg">',
    '<img src="https://img.shields.io/badge/node-22-brightgreen">',
    '<img src="//cdn.example.com/badge.svg">',
    '<img src="/docs/assets/logo.png">',
    '<img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=">',
    '![Logo](docs/assets/logo.png) and <img src="https://img.shields.io/badge/a-b-c">'
  ]) assert.deepEqual(missing(text), [], text);
});

test('skips image references in code, comments and image tags spanning lines', () => {
  for (const text of [
    'Write `<img src="gone.png">` to embed it.',
    '```html\n<img src="gone.png">\n```',
    '~~~\n<img src="gone.png">\n~~~',
    '<!-- <img src="gone.png"> -->',
    '<img\n  src="docs/assets/logo.png"\n  alt="Logo">'
  ]) assert.deepEqual(missing(text), [], text);
});

test('the browser report matches the CLI and the rule can be turned off', () => {
  const files = { 'README.md': '<img src="gone.png">', '.reporeliefrc.json': '{}' };
  assert.deepEqual(browserAnalyze(files), analyze(files));
  assert.deepEqual(
    report('<img src="gone.png">', {}, { severity: { 'docs.link': 'off' } })
      .findings.filter(f => f.id.startsWith('docs.link')),
    []
  );
});

test('only real src attributes identify an image target', () => {
  assert.deepEqual(missing('<img data-src="gone.png" alt=" src=missing.png" src="docs/assets/logo.png">'), []);
});
