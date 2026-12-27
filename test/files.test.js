import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from '../src/analyze.js';
import { parseConfig } from '../src/config.js';
import { localizeReport } from '../docs/i18n.js';

const cli = fileURLToPath(new URL('../bin/reporelief.js', import.meta.url));
const found = (id, files, { sizes, config, paths } = {}) =>
  analyze(files, [], paths, undefined, config && parseConfig(JSON.stringify(config)), { sizes }).findings.filter(f => f.id === id);
const MB = 1000000;

test('files above the limit are one low finding, largest first', () => {
  const sizes = new Map([['media/a.png', 5 * MB + 1], ['media\\b.bin', 15.2 * MB], ['ok.zip', 5 * MB]]);
  const [finding, ...rest] = found('files.large', {}, { sizes });
  assert.equal(rest.length, 0);
  assert.equal(finding.priority, 'low');
  assert.deepEqual(finding.evidence, ['media/b.bin: 15.2 MB', 'media/a.png: 5.0 MB']);
  assert.deepEqual(found('files.large', {}), [], 'no sizes, no check');
});

test('the limit, ignore globs and severity come from the config', () => {
  const sizes = new Map([['a.bin', 2 * MB], ['data/b.bin', 9 * MB]]);
  assert.deepEqual(found('files.large', {}, { sizes, config: { maxFileSizeMB: 1.5, ignore: ['data/**'] } })[0].evidence, ['a.bin: 2.0 MB']);
  assert.deepEqual(found('files.large', {}, { sizes, config: { maxFileSizeMB: 10 } }), []);
  assert.deepEqual(found('files.large', {}, { sizes, config: { severity: { 'files.large': 'off' } } }), []);
  for (const maxFileSizeMB of [0, -1, '5', null, true]) {
    assert.throws(() => parseConfig(JSON.stringify({ maxFileSizeMB })), /maxFileSizeMB/, String(maxFileSizeMB));
  }
});

test('a file with both line endings is reported when no rule covers it', () => {
  const files = { 'src/a.js': 'a\r\nb\nc\r\n', 'crlf.txt': 'a\r\nb\r\n', 'lf.txt': 'a\nb\n', 'old-mac.txt': 'a\rb\r', 'first.txt': '\nb\r\n' };
  const [finding] = found('files.line-endings', files);
  assert.equal(finding.priority, 'low');
  assert.deepEqual(finding.evidence, ['src/a.js: 2 CRLF, 1 LF', 'first.txt: 1 CRLF, 1 LF']);
  for (const name of ['.gitattributes', '.editorconfig']) {
    assert.deepEqual(found('files.line-endings', { ...files, [name]: '' }), [], name);
  }
  assert.equal(found('files.line-endings', { ...files, 'docs/.gitattributes': '' }).length, 1, 'only a root file counts');
  assert.deepEqual(found('files.line-endings', { 'crlf.txt': files['crlf.txt'], 'lf.txt': files['lf.txt'] }), []);
});

test('both findings are translated in the Workbench', () => {
  const report = analyze({ 'a.txt': 'a\r\nb\n' }, [], undefined, undefined, undefined, { sizes: new Map([['b.bin', 6 * MB]]) });
  const translated = localizeReport(report, 'pt-BR');
  for (const id of ['files.large', 'files.line-endings']) {
    const index = report.findings.findIndex(f => f.id === id);
    assert.notEqual(translated.findings[index].title, report.findings[index].title);
    assert.notEqual(translated.findings[index].action, report.findings[index].action);
  }
});

test('the CLI reads sizes without contents and skips ignored, LFS and dependency files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reporelief-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const large = async path => {
    await writeFile(join(root, path), '');
    await truncate(join(root, path), 6 * MB);
  };
  await mkdir(join(root, 'node_modules'));
  for (const path of ['demo.png', 'data ü.bin', 'cache.bin', 'model.onnx', 'node_modules/x.bin']) await large(path);
  await writeFile(join(root, 'notes.txt'), 'a\r\nb\n');
  await writeFile(join(root, '.gitignore'), 'cache.bin\n');
  const audit = (...args) => JSON.parse(execFileSync(process.execPath, [cli, root, ...args], { encoding: 'utf8' }));
  const evidence = report => report.findings.find(f => f.id === 'files.large').evidence.map(item => item.split(':')[0]).sort();

  let report = audit('--json');
  assert.deepEqual(evidence(report), ['cache.bin', 'data ü.bin', 'demo.png', 'model.onnx']);
  assert.ok(report.findings.some(f => f.id === 'files.line-endings'));

  execFileSync('git', ['init', '-q'], { cwd: root });
  await writeFile(join(root, '.gitattributes'), '*.onnx filter=lfs diff=lfs merge=lfs -text\n');
  report = audit('--json');
  assert.deepEqual(evidence(report), ['data ü.bin', 'demo.png']);
  assert.ok(!report.findings.some(f => f.id === 'files.line-endings'));

  const uris = audit('--format', 'sarif').runs[0].results.filter(r => r.ruleId === 'files.large')
    .map(r => r.locations[0].physicalLocation.artifactLocation.uri).sort();
  assert.deepEqual(uris, ['data%20%C3%BC.bin', 'demo.png']);
});
