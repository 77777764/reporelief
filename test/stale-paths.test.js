import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { analyze as browserAnalyze } from '../docs/analyze.js';
import { localizeReport } from '../docs/i18n.js';
import { rules } from '../src/config.js';

const files = (text, extra = {}) => ({
  'README.md': text,
  'src/index.js': '',
  'scripts/build.js': '',
  'docs/guide.md': '# Guide',
  ...extra
});
const run = (text, extra) => analyze(files(text, extra)).findings.filter(f => f.id.startsWith('docs.stale-path'));
const evidence = (text, extra) => run(text, extra).flatMap(f => f.evidence);

test('reports inline code paths that are missing from the inventory, with their line', () => {
  assert.deepEqual(
    evidence('# Setup\n\nRun `node scripts/old.js` then read `docs/legacy.md`.\n\n- `bin/cli.js --help`\n- `./test/unit.test.js`\n- `docs/gone.md#x`'),
    [
      'README.md:3: scripts/old.js',
      'README.md:3: docs/legacy.md',
      'README.md:5: bin/cli.js',
      'README.md:6: test/unit.test.js',
      'README.md:7: docs/gone.md'
    ]
  );
  const [finding] = run('Use `src/gone.js`.');
  assert.equal(finding.priority, 'low');
  assert.equal(finding.id, 'docs.stale-path:README.md:1:src/gone.js');
});

test('accepts files, directories and trailing punctuation that exist', () => {
  assert.deepEqual(evidence('`node scripts/build.js` and `src/` and `docs/guide.md`, `src/index.js:12` ("`docs/guide.md.`") and `docs/guide.md#install`'), []);
  assert.deepEqual(evidence('See `docs/other.md`.', { 'docs/other.md': '' }), []);
});

test('ignores globs, placeholders, absolute paths, URLs, other roots and code blocks', () => {
  for (const text of [
    '`src/**/*.js` `docs/*.md` `test/file?.js` `src/{a,b}.js` `src/[ab].js`',
    '`src/<name>.js` `docs/${NAME}.md` `scripts/$FILE`',
    '`/src/missing.js` `~/src/x.js` `../src/x.js` `C:\\src\\x.js`',
    '`https://example.com/docs/missing.md` `git@host:docs/x.md`',
    '`lib/missing.js` `source/x.js` `mysrc/x.js` `src` `scripts`',
    '```sh\nnode scripts/old.js\n```\n\n    node bin/old.js\n\n~~~\n`docs/legacy.md`\n~~~',
    '<!-- `docs/legacy.md` -->\nPlain docs/legacy.md and [link](docs/legacy.md) text.'
  ]) assert.deepEqual(evidence(text), [], text);
});

test('reports each path once per line and only reads Markdown files', () => {
  assert.deepEqual(evidence('`src/a.js` and `src/a.js src/b.js`'), ['README.md:1: src/a.js', 'README.md:1: src/b.js']);
  assert.deepEqual(analyze({ 'src/index.js': '// `src/gone.js`', 'notes.txt': '`src/gone.js`', 'README.md': '#' })
    .findings.filter(f => f.id.startsWith('docs.stale-path')), []);
});

test('respects severity and ignore settings, and the browser build matches', () => {
  const text = 'Run `scripts/old.js`.';
  const config = value => ({ '.reporeliefrc.json': JSON.stringify(value) });
  assert.deepEqual(run(text, config({ severity: { 'docs.stale-path': 'off' } })), []);
  assert.deepEqual(run(text, config({ ignore: ['scripts/old.js'] })).length, 1);
  assert.deepEqual(run(text, config({ ignore: ['README.md'] })), []);
  assert.equal(rules.find(rule => rule.id === 'docs.stale-path').severity, 'low');
  const report = browserAnalyze(files(text));
  const finding = report.findings.find(f => f.id.startsWith('docs.stale-path'));
  assert.deepEqual(finding.evidence, ['README.md:1: scripts/old.js']);
  const translated = localizeReport(report, 'pt-BR').findings.find(f => f.id === finding.id);
  assert.notEqual(translated.title, finding.title);
  assert.notEqual(translated.action, finding.action);
});

test('checks a quoted path as one argument and keeps adjacent paths separate', () => {
  const text = [
    'Run `node "./scripts/build site.js" --out docs/out.md`.',
    "Open `cat 'docs/Getting started (old).md' 'docs/guide.md'`.",
    'Skip `node "scripts/my *.js"`.'
  ].join('\n');
  const inventory = files(text, { 'scripts/build site.js': '' });
  for (const scan of [analyze, browserAnalyze]) {
    const paths = scan(inventory).findings.filter(f => f.id.startsWith('docs.stale-path'));
    assert.deepEqual(paths.flatMap(f => f.evidence), [
      'README.md:1: docs/out.md',
      'README.md:2: docs/Getting started (old).md'
    ]);
  }
});
