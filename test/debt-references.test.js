import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { analyze as browserAnalyze } from '../docs/analyze.js';

const debt = files => analyze(files).findings.filter(f => f.id.startsWith('debt:')).flatMap(f => f.evidence);

test('markers that reference an issue are already tracked', () => {
  const files = {
    'src/cart.js': [
      '// TODO(#12): split the total',
      '// FIXME PROJ-45 rounding',
      '// HACK: see https://github.com/acme/shop/issues/7',
      '// TODO GH-3 retry',
      '// TODO: validate input',
      '/* FIXME */',
    ].join('\n'),
  };
  assert.deepEqual(debt(files), ['src/cart.js:5', 'src/cart.js:6']);
  assert.deepEqual(browserAnalyze(files), analyze(files));
});

test('tokens that only look like ticket keys do not count as references', () => {
  const files = {
    'src/encode.py': [
      '# TODO: handle UTF-8 input',
      '# FIXME use SHA-256 here',
      '# TODO decode ISO-8859-1 too',
      '# HACK color #fff until the theme loads',
      '# TODO keep HTTP-2 off',
      '# TODO: a&#38;b escape',
    ].join('\n'),
  };
  assert.deepEqual(debt(files), [1, 2, 3, 4, 5, 6].map(line => `src/encode.py:${line}`));
});

test('a file whose markers are all tracked has no debt finding', () => {
  assert.deepEqual(analyze({ 'src/a.js': '// TODO #1 later\n' }).findings.filter(f => f.id.startsWith('debt:')), []);
  assert.deepEqual(debt({ 'src/a.js': '// todo #1 lowercase is not a marker\n// NOTE PROJ-2\n' }), []);
});
