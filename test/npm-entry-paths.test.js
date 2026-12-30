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

const pkg = fields => JSON.stringify({ name: 'sample', ...fields });
const entryFindings = files => analyze(files).findings.filter(f => f.id.startsWith('ci.npm-entry-path'));
const evidence = files => entryFindings(files).map(f => f.evidence[1]);

test('entries that exist, with Node\'s extension and folder resolution, are accepted', () => {
  const files = {
    'package.json': pkg({
      main: './index',
      module: 'esm/index.mjs',
      bin: { sample: './bin/cli.js', other: 'bin/other' }
    }),
    'index.js': '', 'esm/index.mjs': '', 'bin/cli.js': '', 'bin/other': '',
    'packages/lib/package.json': pkg({ main: 'lib', bin: 'cli.js' }),
    'packages/lib/lib/index.js': '', 'packages/lib/cli.js': ''
  };
  assert.deepEqual(entryFindings(files), []);
  assert.deepEqual(entryFindings({ 'package.json': pkg({ main: 'data' }), 'data.json': '{}' }), []);
});

test('a missing bin, main or module is one medium finding per target, naming the fields', () => {
  const files = {
    'package.json': pkg({ main: 'src/index.js', module: './src/index.js', bin: { sample: 'bin/sample.js', ok: 'bin/ok.js' } }),
    'src/util.js': '', 'bin/ok.js': ''
  };
  const findings = entryFindings(files);
  assert.deepEqual(findings.map(f => f.id), ['ci.npm-entry-path:package.json:src/index.js', 'ci.npm-entry-path:package.json:bin/sample.js']);
  assert.ok(findings.every(f => f.priority === 'medium'));
  assert.deepEqual(findings.map(f => f.evidence), [
    ['package.json', 'main, module -> src/index.js'],
    ['package.json', 'bin.sample -> bin/sample.js']
  ]);
  assert.deepEqual(evidence({ 'package.json': pkg({ bin: './cli.js' }) }), ['bin -> cli.js']);
  assert.deepEqual(evidence({ 'packages/a/package.json': pkg({ main: 'main.js' }), 'packages/a/index.js': '' }),
    ['main -> packages/a/main.js']);
});

test('a build output folder that is not in the repository is left to the build', () => {
  for (const script of ['build', 'prepare', 'prepack', 'prepublishOnly']) {
    const files = { 'package.json': pkg({ main: 'dist/index.js', module: 'dist/esm/index.mjs', bin: 'dist/cli.js', scripts: { [script]: 'tsc' } }), 'src/index.ts': '' };
    assert.deepEqual(entryFindings(files), [], script);
  }
  assert.deepEqual(evidence({ 'package.json': pkg({ main: 'dist/index.js' }), 'src/index.ts': '' }), ['main -> dist/index.js']);
  assert.deepEqual(evidence({ 'package.json': pkg({ main: 'dist/index.js', scripts: { build: 'tsc' } }), 'dist/other.js': '' }),
    ['main -> dist/index.js']);
  assert.deepEqual(evidence({ 'package.json': pkg({ main: 'index.js', scripts: { build: 'tsc' } }) }), ['main -> index.js']);
  assert.deepEqual(evidence({ 'package.json': pkg({ main: 'dist/index.js', scripts: { build: '  ' } }) }), ['main -> dist/index.js']);
});

test('non-path values, paths outside the package root and ignored targets are skipped', () => {
  for (const fields of [
    { main: '' }, { main: 42 }, { bin: ['cli.js'] }, { bin: { a: null } }, { module: '/abs/index.js' },
    { main: 'https://example.com/index.js' }, { main: '../outside.js' }, { main: 'C:/index.js' }
  ]) assert.deepEqual(entryFindings({ 'package.json': pkg(fields) }), [], JSON.stringify(fields));
  assert.deepEqual(entryFindings({ 'package.json': pkg({ main: 'gone.js' }), '.reporeliefrc.json': JSON.stringify({ ignore: ['gone.js'] }) }), []);
  assert.deepEqual(entryFindings({ 'package.json': '{ not json' }), []);
});

test('severity overrides apply, the browser engine agrees and pt-BR is translated', () => {
  const files = {
    'package.json': pkg({ bin: 'cli.js' }),
    '.reporeliefrc.json': JSON.stringify({ severity: { 'ci.npm-entry-path': 'high' } })
  };
  assert.deepEqual(entryFindings(files).map(f => f.priority), ['high']);
  assert.deepEqual(browserAnalyze(files), analyze(files));
  const [english] = entryFindings(files);
  const portuguese = localizeReport(analyze(files), 'pt-BR').findings.find(f => f.id === english.id);
  assert.notEqual(portuguese.title, english.title);
  assert.notEqual(portuguese.action, english.action);
});

test('CLI reports a missing entry from the files on disk', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reporelief-entries-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'bin'));
  await writeFile(join(root, 'bin/real.js'), '');
  await writeFile(join(root, 'package.json'), pkg({ main: 'bin/real.js', bin: { sample: 'bin/sample.js' } }));
  const cli = [fileURLToPath(new URL('../bin/reporelief.js', import.meta.url)), root, '--json', '--only', 'ci.npm-entry-path'];
  const run = () => JSON.parse(spawnSync(process.execPath, cli, { encoding: 'utf8' }).stdout).findings.map(f => f.id);
  assert.deepEqual(run(), ['ci.npm-entry-path:package.json:bin/sample.js']);
  await writeFile(join(root, 'bin/sample.js'), '');
  assert.deepEqual(run(), []);
});

test('bin requires the literal file even when main resolves the same target', () => {
  assert.deepEqual(evidence({
    'package.json': pkg({ main: 'cli', bin: 'cli' }), 'cli.js': ''
  }), ['bin -> cli']);
  assert.deepEqual(evidence({
    'package.json': pkg({ main: 'cmd', bin: { tool: 'cmd' } }), 'cmd/index.js': ''
  }), ['bin.tool -> cmd']);
  assert.deepEqual(evidence({ 'package.json': pkg({ main: 'lib' }), 'lib/unrelated.js': '' }), ['main -> lib']);
  assert.deepEqual(evidence({ 'packages/app/package.json': pkg({ bin: '../outside.js' }) }), []);
});
