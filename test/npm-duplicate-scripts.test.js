import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyze } from '../src/analyze.js';
import { analyze as browserAnalyze } from '../docs/analyze.js';

const manifest = scripts => JSON.stringify({ name: 'sample', scripts });
const duplicateFindings = files => analyze(files).findings.filter(finding => finding.id.startsWith('ci.npm-duplicate-script'));

test('distinct, blank and non-string script commands are not duplicates', () => {
  assert.deepEqual(duplicateFindings({
    'package.json': manifest({ test: 'node --test', lint: 'eslint . --fix', build: 'tsc -p tsconfig.json', blank: '   ', empty: '', number: 42 }),
    'README.md': '# sample'
  }), []);
  for (const scripts of [undefined, null, [], 'eslint .']) {
    assert.deepEqual(duplicateFindings({ 'package.json': manifest(scripts) }), []);
  }
});

test('repeated commands are reported by name without exposing command arguments', () => {
  const files = {
    'package.json': manifest({
      test: 'node --test',
      lint: 'eslint .',
      check: 'eslint .',
      build: 'tsc',
      compile: ' tsc ',
      fix: 'eslint . --fix'
    }),
    'README.md': '# sample'
  };
  assert.deepEqual(duplicateFindings(files).map(({ id, priority, evidence }) => [id, priority, evidence]), [
    ['ci.npm-duplicate-script:package.json', 'low',
      ['package.json: scripts.lint, scripts.check', 'package.json: scripts.build, scripts.compile']]
  ]);
});

test('monorepos keep package paths, honor ignore and severity, and share browser parity', () => {
  const files = {
    'packages/one/package.json': manifest({ lint: 'eslint .', check: 'eslint .' }),
    'packages/two/package.json': manifest({ build: 'tsc', compile: 'tsc' }),
    'fixture/package.json': manifest({ a: 'node --test', b: 'node --test' }),
    '.reporeliefrc.json': JSON.stringify({ ignore: ['fixture'], severity: { 'ci.npm-duplicate-script': 'high' } })
  };
  assert.deepEqual(duplicateFindings(files).map(({ id, priority, evidence }) => [id, priority, evidence]), [
    ['ci.npm-duplicate-script:packages/one/package.json', 'high',
      ['packages/one/package.json: scripts.lint, scripts.check']],
    ['ci.npm-duplicate-script:packages/two/package.json', 'high',
      ['packages/two/package.json: scripts.build, scripts.compile']]
  ]);
  assert.deepEqual(browserAnalyze(files), analyze(files));
  const off = { ...files, '.reporeliefrc.json': JSON.stringify({ ignore: ['fixture'], severity: { 'ci.npm-duplicate-script': 'off' } }) };
  assert.equal(duplicateFindings(off).length, 0);
});

test('CLI includes duplicate npm scripts in the JSON report', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reporelief-npm-duplicates-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'package.json'), manifest({ build: 'tsc', compile: 'tsc' }) + '\n');
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../bin/reporelief.js', import.meta.url)),
    root, '--json', '--only', 'ci.npm-duplicate-script'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const findings = JSON.parse(result.stdout).findings;
  assert.deepEqual(findings.map(finding => finding.id), ['ci.npm-duplicate-script:package.json']);
  assert.ok(findings[0].evidence.includes('package.json: scripts.build, scripts.compile'));
});

test('shared command arguments stay out of exported evidence', () => {
  const cmd = 'tool --token example-private-value';
  const findings = duplicateFindings({ 'package.json': manifest({ a: cmd, b: cmd }) });
  assert.equal(findings.length, 1);
  assert.doesNotMatch(JSON.stringify(findings), /example-private-value/);
});
