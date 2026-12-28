import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { analyze as browserAnalyze } from '../docs/analyze.js';
import { localizeReport } from '../docs/i18n.js';

const findings = (text, config = {}) => analyze({ 'docs/README.md': text, 'docs/setup.md': '# Setup', '.reporeliefrc.json': JSON.stringify(config) })
  .findings.filter(f => f.id.startsWith('docs.empty-link'));
const evidence = text => findings(text).flatMap(f => f.evidence);

test('reports links without text, without a URL and with a placeholder URL', () => {
  for (const [text, line, problem] of [
    ['# Title\n\nSee [](setup.md).', 3, '[](setup.md) has no link text'],
    ['[ ](https://github.com)', 1, '[ ](https://github.com) has no link text'],
    ['Read the [guide]().', 1, '[guide]() has no URL'],
    ['Read the [guide](<>).', 1, '[guide](<>) has no URL'],
    ['![Screenshot]()', 1, '![Screenshot]() has no URL'],
    ['[![Build](setup.md)]()', 1, '[![Build](setup.md)]() has no URL'],
    ['a\r\n\r\n- [docs](https://example.com)', 3, '[docs](https://example.com) has a placeholder URL'],
    ['[docs](http://www.example.org/guide "Guide")', 1, '[docs](http://www.example.org/guide "Guide") has a placeholder URL'],
    ['[docs][d]\n\n[d]: https://example.com/', 3, '[d]: https://example.com/ has a placeholder URL']
  ]) assert.deepEqual(evidence(text), [`docs/README.md:${line}: ${problem}`], text);
});

test('accepts complete links, images without alt text and code', () => {
  for (const text of [
    '[setup](setup.md) and [site](https://github.com "Site")',
    '[`setup`](setup.md)',
    '![](setup.md) and [![](setup.md)](https://github.com)',
    '- [ ] open\n- [x] done (soon)',
    '[mail](mailto:me@example.com)',
    '[site](https://notexample.com) and [other](https://example.com.br)',
    'Write `[text]()` or ``[](url)``.',
    '```md\n[text]()\n[](url)\n```',
    '    auto f = [](int x) { return x; };',
    '<!-- [guide]() -->',
    '\\[guide]()'
  ]) assert.deepEqual(evidence(text), [], text);
});

test('reports each problem of a line, also in the browser, and follows the configuration', () => {
  const files = { 'README.md': '[a]() and [](b.md)', 'b.md': '# B' };
  const report = analyze(files);
  const found = report.findings.filter(f => f.id.startsWith('docs.empty-link:'));
  assert.equal(found.length, 2);
  assert.equal(found[0].priority, 'medium');
  assert.notEqual(localizeReport(report, 'pt-BR').findings.find(f => f.id === found[0].id).title, found[0].title);
  assert.deepEqual(browserAnalyze(files), report);
  assert.deepEqual(findings('[a]()', { severity: { 'docs.empty-link': 'off' } }), []);
});
