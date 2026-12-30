import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyze } from '../src/analyze.js';
import { analyze as browserAnalyze } from '../docs/analyze.js';
import { localizeReport } from '../docs/i18n.js';

const pr = 'community.pr-template';
const issue = 'community.issue-template';
const found = files => analyze(files).findings.filter(f => f.id === pr || f.id === issue).map(f => f.id);

test('a repository without templates gets one low suggestion for each', () => {
  const report = analyze({}).findings.filter(f => f.id === pr || f.id === issue);
  assert.deepEqual(report.map(f => f.id), [pr, issue]);
  assert.ok(report.every(f => f.priority === 'low'));
  assert.ok(report[0].evidence.some(e => e.includes('PULL_REQUEST_TEMPLATE.md')));
  assert.ok(report[1].evidence.some(e => e.includes('.github/ISSUE_TEMPLATE/')));
});

test('a pull request template is found where GitHub reads it, in any letter case', () => {
  for (const path of [
    'PULL_REQUEST_TEMPLATE.md',
    'docs/PULL_REQUEST_TEMPLATE.md',
    '.github/PULL_REQUEST_TEMPLATE.md',
    '.github/pull_request_template.md',
    '.github/PULL_REQUEST_TEMPLATE/feature.md',
    'docs/pull_request_template/bugfix.md'
  ]) assert.deepEqual(found({ [path]: '## Checks' }), [issue], path);
  for (const path of [
    'src/PULL_REQUEST_TEMPLATE.md',
    '.github/workflows/PULL_REQUEST_TEMPLATE.md',
    '.github/PULL_REQUEST_TEMPLATE.txt',
    '.github/PULL_REQUEST_TEMPLATE/notes.txt',
    '.github/PULL_REQUEST_TEMPLATE/nested/feature.md'
  ]) assert.deepEqual(found({ [path]: '## Checks' }), [pr, issue], path);
});

test('an issue template counts in .github/ISSUE_TEMPLATE/ or as the legacy single file', () => {
  for (const path of [
    '.github/ISSUE_TEMPLATE/bug_report.md',
    '.github/ISSUE_TEMPLATE/bug.yml',
    '.github/issue_template/feature.yaml',
    'ISSUE_TEMPLATE.md',
    'docs/ISSUE_TEMPLATE.md',
    '.github/issue_template.md'
  ]) assert.deepEqual(found({ [path]: 'name: Bug' }), [pr], path);
  for (const path of [
    '.github/ISSUE_TEMPLATE/config.yml',
    '.github/ISSUE_TEMPLATE/config.yaml',
    'ISSUE_TEMPLATE/bug.md',
    'docs/ISSUE_TEMPLATE/bug.md',
    'src/ISSUE_TEMPLATE.md',
    '.github/ISSUE_TEMPLATE/notes.txt',
    '.github/ISSUE_TEMPLATE/forms/bug.yml'
  ]) assert.deepEqual(found({ [path]: 'blank_issues_enabled: false' }), [pr, issue], path);
});

test('backslash paths are normalized, and ignores and severity overrides apply', () => {
  assert.deepEqual(found({ '.github\\PULL_REQUEST_TEMPLATE.md': '', '.github\\ISSUE_TEMPLATE\\bug.md': '' }), []);
  const files = {
    '.github/PULL_REQUEST_TEMPLATE.md': '',
    '.github/ISSUE_TEMPLATE/bug.md': '',
    '.reporeliefrc.json': JSON.stringify({ ignore: ['.github'], severity: { [pr]: 'medium', [issue]: 'off' } })
  };
  assert.deepEqual(analyze(files).findings.filter(f => f.id === pr || f.id === issue).map(f => [f.id, f.priority]),
    [[pr, 'medium']]);
  assert.deepEqual(browserAnalyze(files), analyze(files));
});

test('the suggestions are translated for the pt-BR report', () => {
  const english = analyze({}).findings.filter(f => f.id === pr || f.id === issue);
  const portuguese = localizeReport(analyze({}), 'pt-BR').findings.filter(f => f.id === pr || f.id === issue);
  assert.equal(portuguese.length, 2);
  for (const [index, finding] of portuguese.entries()) {
    assert.notEqual(finding.title, english[index].title);
    assert.notEqual(finding.action, english[index].action);
    assert.notDeepEqual(finding.evidence, english[index].evidence);
  }
});

test('CLI finds templates in folders on disk', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reporelief-templates-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cli = [fileURLToPath(new URL('../bin/reporelief.js', import.meta.url)), root, '--json'];
  const ids = () => JSON.parse(spawnSync(process.execPath, cli, { encoding: 'utf8' }).stdout).findings
    .map(f => f.id).filter(id => id === pr || id === issue);
  await mkdir(join(root, '.github/ISSUE_TEMPLATE'), { recursive: true });
  await writeFile(join(root, '.github/ISSUE_TEMPLATE/config.yml'), 'blank_issues_enabled: false\n');
  assert.deepEqual(ids(), [pr, issue]);
  await writeFile(join(root, '.github/ISSUE_TEMPLATE/bug.yml'), 'name: Bug\n');
  await mkdir(join(root, '.github/PULL_REQUEST_TEMPLATE'));
  await writeFile(join(root, '.github/PULL_REQUEST_TEMPLATE/feature.md'), '## Checks\n');
  assert.deepEqual(ids(), []);
});
