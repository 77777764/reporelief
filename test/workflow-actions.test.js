import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { localizeReport } from '../docs/i18n.js';

const path = '.github/workflows/ci.yml';
const found = (text, file = path, extra = {}) => analyze({ [file]: text, ...extra }).findings
  .filter(finding => finding.id.startsWith('ci.action-version:'));
const evidence = (...args) => found(...args).flatMap(finding => finding.evidence);

test('outdated major versions are reported with their lines', () => {
  const text = [
    'jobs:', '  test:', '    steps:',
    '      - uses: actions/checkout@v2',
    '      - name: Node', '        "uses": "actions/setup-node@v3.8.1" # old',
    '      - uses: actions/cache/restore@v3',
    '      - uses: Actions/Upload-Artifact@v3'
  ].join('\r\n');
  assert.deepEqual(evidence(text), [
    `${path}:4: actions/checkout@v2 -> v4`,
    `${path}:6: actions/setup-node@v3 -> v4`,
    `${path}:7: actions/cache@v3 -> v4`,
    `${path}:8: Actions/Upload-Artifact@v3 -> v4`
  ]);
  assert.equal(found(text).length, 1, 'one finding for each workflow');
  assert.equal(found(text)[0].priority, 'medium');
});

test('current, unknown and unversioned uses are not findings', () => {
  for (const uses of [
    'actions/checkout@v4', 'actions/checkout@v10', 'actions/setup-python@v5.1.0', 'actions/deploy-pages@v3',
    'acme/checkout@v1', 'actions/checkout@main', './.github/actions/checkout', 'docker://alpine:3',
    'actions/checkout@2541b1294d2704b0964813337f33b291d3f8596b # v3.0.2'
  ]) assert.deepEqual(evidence(`steps:\n  - uses: ${uses}`), [], uses);
  assert.deepEqual(evidence('steps:\n  # - uses: actions/checkout@v2'), []);
});

test('only workflow files are read, and not the text of their scripts', () => {
  const step = 'steps:\n  - uses: actions/checkout@v2';
  assert.equal(evidence(step, '.github/workflows/release.yaml').length, 1);
  for (const file of ['docs/ci.yml', '.github/dependabot.yml', '.github/workflows/old/ci.yml', '.github/workflows/README.md']) {
    assert.deepEqual(evidence(step, file), [], file);
  }
  assert.deepEqual(evidence([
    'steps:', '  - run: |', '      cat > ci.yml <<END', '      - uses: actions/checkout@v2', '', '      END',
    '  - uses: actions/setup-go@v3'
  ].join('\n')), [`${path}:7: actions/setup-go@v3 -> v5`]);
});

test('the rule can be configured and is translated', () => {
  const text = 'steps:\n  - uses: actions/checkout@v2';
  const severity = level => ({ '.reporeliefrc.json': JSON.stringify({ severity: { 'ci.action-version': level } }) });
  assert.equal(found(text, path, severity('low'))[0].priority, 'low');
  assert.deepEqual(found(text, path, severity('off')), []);
  const report = analyze({ [path]: text });
  const index = report.findings.findIndex(finding => finding.id === `ci.action-version:${path}`);
  const translated = localizeReport(report, 'pt-BR').findings[index];
  assert.notEqual(translated.title, report.findings[index].title);
  assert.notEqual(translated.action, report.findings[index].action);
});
