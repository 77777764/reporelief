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

const id = 'files.lockfile-conflict';
const lockFindings = (files, availablePaths, config = {}, options = {}) => {
  const withConfig = { ...files, '.reporeliefrc.json': JSON.stringify(config) };
  const inventory = availablePaths ?? Object.keys(withConfig);
  return analyze(withConfig, [], inventory, undefined, undefined, options)
    .findings.filter(f => f.id.split(':', 1)[0] === id);
};

test('no lockfile or a single lockfile reports no conflict', () => {
  assert.deepEqual(lockFindings({ 'package.json': '{}' }), []);
  for (const lockfile of ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'bun.lock']) {
    assert.deepEqual(lockFindings({ 'package.json': '{}', [lockfile]: '' }), [], lockfile);
  }
});

test('conflicting lockfiles in the root directory are reported with medium priority and locations', () => {
  const files = {
    'package.json': '{}\n',
    'yarn.lock': '# yarn\n',
    'package-lock.json': '{}\n',
    'pnpm-lock.yaml': 'lockfileVersion: 9.0\n'
  };
  const report = analyze(files, [], Object.keys(files), undefined, undefined, { includeLocations: true });
  const [finding, ...rest] = report.findings.filter(f => f.id.split(':', 1)[0] === id);
  assert.deepEqual(rest, []);
  assert.equal(finding.id, id);
  assert.equal(finding.priority, 'medium');
  assert.deepEqual(finding.evidence, [
    'package-lock.json',
    'pnpm-lock.yaml',
    'yarn.lock'
  ]);
  assert.deepEqual(finding.locations, [
    { path: 'package-lock.json' },
    { path: 'pnpm-lock.yaml' },
    { path: 'yarn.lock' }
  ]);
  assert.match(finding.action, /install drift/i);
  assert.deepEqual(browserAnalyze(files), analyze(files));

  const pt = localizeReport(report, 'pt-BR').findings.find(f => f.id === finding.id);
  assert.notEqual(pt.title, finding.title);
  assert.notEqual(pt.action, finding.action);
});

test('bun.lockb and bun.lock participate in lockfile conflict detection via inventory', () => {
  const [finding] = lockFindings(
    { 'package.json': '{}\n' },
    ['package.json', 'package-lock.json', 'bun.lockb'],
    {},
    { includeLocations: true }
  );
  assert.equal(finding.id, id);
  assert.deepEqual(finding.evidence, ['bun.lockb', 'package-lock.json']);
  assert.deepEqual(finding.locations, [{ path: 'bun.lockb' }, { path: 'package-lock.json' }]);

  const [bunOnly] = lockFindings(
    { 'package.json': '{}\n' },
    ['package.json', 'bun.lock', 'bun.lockb']
  );
  assert.deepEqual(bunOnly.evidence, ['bun.lock', 'bun.lockb']);
});

test('lockfiles in separate directories are allowed while conflicts inside a subdirectory are flagged', () => {
  assert.deepEqual(lockFindings({
    'package-lock.json': '{}\n',
    'packages/web/yarn.lock': '# yarn\n',
    'packages/api/pnpm-lock.yaml': 'lockfileVersion: 9.0\n'
  }), []);

  const findings = lockFindings({
    'package-lock.json': '{}\n',
    'packages/web/package-lock.json': '{}\n',
    'packages/web/yarn.lock': '# yarn\n',
    'packages\\api\\pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
    'packages\\api\\bun.lockb': ''
  });
  assert.deepEqual(findings.map(f => f.id), [
    `${id}:packages/api`,
    `${id}:packages/web`
  ]);
  assert.deepEqual(findings[0].evidence, ['packages/api/bun.lockb', 'packages/api/pnpm-lock.yaml']);
  assert.deepEqual(findings[1].evidence, ['packages/web/package-lock.json', 'packages/web/yarn.lock']);
});

test('changed-only scans report a conflict only when a participating lockfile changed', () => {
  const inventory = ['src/app.js', 'package-lock.json', 'yarn.lock'];
  const conflicts = changed => analyze({}, changed, inventory, undefined, undefined, { scoped: true })
    .findings.filter(f => f.id === id);
  assert.deepEqual(conflicts(['src/app.js']), []);
  assert.deepEqual(conflicts(['yarn.lock'])[0].evidence, ['package-lock.json', 'yarn.lock']);
});

test('directories named like lockfiles are not flagged', () => {
  assert.deepEqual(lockFindings(
    { 'package-lock.json': '{}\n', 'yarn.lock/notes.txt': 'hello\n' },
    ['package-lock.json', 'yarn.lock', 'yarn.lock/notes.txt'],
    {},
    { directories: new Set(['yarn.lock']) }
  ), []);
});

test('ignore patterns and severity overrides apply to lockfile conflicts', () => {
  const files = {
    'package-lock.json': '{}\n',
    'yarn.lock': '# yarn\n',
    'examples/demo/package-lock.json': '{}\n',
    'examples/demo/pnpm-lock.yaml': 'lockfileVersion: 9.0\n'
  };
  assert.deepEqual(lockFindings(files, undefined, { ignore: ['yarn.lock', 'examples/**'] }), []);
  assert.deepEqual(lockFindings(files, undefined, { severity: { [id]: 'off' } }), []);
  const [finding] = lockFindings(files, undefined, { ignore: ['examples/**'], severity: { [id]: 'high' } });
  assert.equal(finding.id, id);
  assert.equal(finding.priority, 'high');
});

test('CLI detects unread .lock and binary bun.lockb conflicts in JSON and SARIF output', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reporelief-lockfile-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'package.json'), '{"name":"cli-lock-test"}\n');
  await writeFile(join(root, 'package-lock.json'), '{"lockfileVersion":3}\n');
  await writeFile(join(root, 'yarn.lock'), '# yarn lockfile v1\n');
  await writeFile(join(root, 'bun.lockb'), Buffer.from([0x00, 0x01, 0x02, 0x03]));
  await mkdir(join(root, 'packages', 'app'), { recursive: true });
  await writeFile(join(root, 'packages', 'app', 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');

  const cli = fileURLToPath(new URL('../bin/reporelief.js', import.meta.url));
  const jsonRun = spawnSync(process.execPath, [cli, root, '--only', id, '--json'], { encoding: 'utf8' });
  assert.equal(jsonRun.status, 0, jsonRun.stderr);
  const jsonReport = JSON.parse(jsonRun.stdout);
  assert.equal(jsonReport.findings.length, 1);
  assert.equal(jsonReport.findings[0].id, id);
  assert.equal(jsonReport.findings[0].priority, 'medium');
  assert.deepEqual(jsonReport.findings[0].evidence, ['bun.lockb', 'package-lock.json', 'yarn.lock']);

  const sarifRun = spawnSync(process.execPath, [cli, root, '--only', id, '--format', 'sarif'], { encoding: 'utf8' });
  assert.equal(sarifRun.status, 0, sarifRun.stderr);
  const sarif = JSON.parse(sarifRun.stdout);
  const uris = sarif.runs[0].results.map(r => r.locations?.[0]?.physicalLocation?.artifactLocation?.uri).sort();
  assert.deepEqual(uris, ['bun.lockb', 'package-lock.json', 'yarn.lock']);
});
