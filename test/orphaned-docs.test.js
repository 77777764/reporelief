import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { analyze as browserAnalyze } from '../docs/analyze.js';
import { localizeReport } from '../docs/i18n.js';

const finding = files => analyze(files).findings.find(f => f.id === 'docs.orphan');
const orphans = files => finding(files)?.evidence ?? [];

test('lists docs without an inbound link in one low-priority finding', () => {
  const files = {
    'README.md': '[Guide](docs/guide.md)',
    'docs/guide.md': '[API][api]\n\n[api]: ./reference/api.md#start',
    'docs/reference/api.md': '# API',
    'docs/old-plan.md': '# Plan',
    'packages/ui/docs/theme.markdown': '# Theme'
  };
  assert.equal(finding(files).priority, 'low');
  assert.deepEqual(orphans(files), ['docs/old-plan.md', 'packages/ui/docs/theme.markdown']);
  assert.deepEqual(browserAnalyze(files), analyze(files));
  assert.notEqual(localizeReport(analyze(files), 'pt-BR').findings.find(f => f.id === 'docs.orphan').action, finding(files).action);
});

test('accepts the other ways a page can link to a file', () => {
  for (const link of [
    '[x](/docs/my%20page.md)',
    '[x](<docs/my page.md>)',
    '[x](docs/my%20page)',
    '[x](docs/)',
    '<a href="docs/my%20page.md#top">x</a>'
  ]) assert.deepEqual(orphans({ 'README.md': link, 'docs/my page.md': '' }), [], link);
});

test('links to itself, in code or on other sites do not count', () => {
  for (const [path, text] of [
    ['docs/page.md', '[Top](page.md#top)'],
    ['README.md', '```md\n[x](docs/page.md)\n<a href="docs/page.md">x</a>\n```'],
    ['README.md', '`[x](docs/page.md)`'],
    ['README.md', '[x](https://example.com/docs/page.md)'],
    ['README.md', '[x](https://github.com/other/project/blob/main/docs/page.md)'],
    ['README.md', '[x](docs/nested/)'],
    ['src/links.js', '// [x](docs/page.md)']
  ]) assert.deepEqual(orphans({ 'docs/page.md': '', [path]: text }), ['docs/page.md'], text);
});

test('leaves out entry pages, community files and Markdown outside docs folders', () => {
  assert.deepEqual(orphans({
    'README.md': '', 'AGENTS.md': '', 'examples/notes.md': '', 'docs/README.md': '', 'docs/index.md': '',
    'docs/SUMMARY.md': '', 'docs/CHANGELOG.md': '', 'docs/LICENSE.md': '', 'docs/SECURITY.md': '',
    'docs/CONTRIBUTING.md': '', 'docs/CODE_OF_CONDUCT.md': '', 'docs/notes.txt': ''
  }), []);
});

test('settings can ignore pages, change the priority or turn the rule off', () => {
  const files = config => ({ 'docs/a.md': '', 'docs/archive/b.md': '', '.reporeliefrc.json': JSON.stringify(config) });
  assert.deepEqual(orphans(files({ ignore: ['docs/archive'] })), ['docs/a.md']);
  assert.equal(finding(files({ severity: { 'docs.orphan': 'medium' } })).priority, 'medium');
  assert.equal(finding(files({ severity: { 'docs.orphan': 'off' } })), undefined);
});
