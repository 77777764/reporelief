import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from '../src/analyze.js';
import { parseConfig } from '../src/config.js';
import { localizeReport } from '../docs/i18n.js';

const cli = fileURLToPath(new URL('../bin/reporelief.js', import.meta.url));
const found = (files, { config, paths } = {}) =>
  analyze(files, [], paths, undefined, config && parseConfig(JSON.stringify(config)))
    .findings.filter(f => f.id === 'files.scratch-dir');
const id = 'files.scratch-dir';

test('scratch folders are listed with their file count, largest first', () => {
  const files = {
    'tmp/a.log': 'a\n',
    'tmp/b.log': 'b\n',
    'logs/today.txt': 'c\n',
    'backup/2024/notes.md': '# Notes\n',
    'src/app.js': 'export const app = 1;\n',
    'notes/todo.md': '# Todo\n'
  };
  const [finding, ...rest] = found(files);
  assert.deepEqual(rest, []);
  assert.equal(finding.priority, 'low');
  assert.equal(finding.title, 'Review temporary or scratch directories');
  assert.deepEqual(finding.evidence, ['tmp/: 2 files', 'backup/: 1 file', 'logs/: 1 file']);
  assert.match(finding.action, /\.gitignore/);
});

test('common scratch names are matched at any directory level, case-insensitively', () => {
  for (const name of ['tmp', 'TMP', 'temp', 'Temp', 'log', 'logs', 'backup', 'backups', 'old']) {
    assert.equal(found({ [`${name}/data.txt`]: 'x\n' })[0].evidence[0], `${name}/: 1 file`, name);
  }
  assert.deepEqual(found({ 'packages/api/tmp/cache.txt': 'x\n' })[0].evidence, ['packages/api/tmp/: 1 file']);
  // Only the outermost scratch folder is listed, so nested matches are counted once.
  assert.deepEqual(found({ 'tmp/old/a.txt': 'x\n', 'tmp/old/b.txt': 'y\n' })[0].evidence, ['tmp/: 2 files']);
});

test('a folder holding only a marker file is left alone', () => {
  for (const marker of ['.gitkeep', '.gitignore', '.keep', '__init__.py', 'py.typed']) {
    assert.deepEqual(found({ [`logs/${marker}`]: '' }), [], marker);
    assert.deepEqual(found({ [`tmp/${marker}`]: '', 'logs/a.txt': 'x\n' }).map(f => f.evidence), [['logs/: 1 file']], marker);
  }
  assert.deepEqual(found({ 'src/app.js': 'export const app = 1;\n', 'old-docs/guide.md': '# Guide\n' }), []);
  assert.deepEqual(found({}), []);
});

test('scratch folders respect ignore globs and severity', () => {
  const files = { 'tmp/a.log': 'a\n', 'logs/b.txt': 'b\n' };
  assert.deepEqual(found(files, { config: { ignore: ['tmp/**'] } }).map(f => f.evidence), [['logs/: 1 file']]);
  assert.deepEqual(found(files, { config: { severity: { [id]: 'off' } } }), []);
  assert.equal(found(files, { config: { severity: { [id]: 'high' } } })[0].priority, 'high');
});

test('the finding is translated in the Workbench', () => {
  const report = analyze({ 'tmp/a.log': 'a\n' });
  const [finding] = report.findings.filter(f => f.id === id);
  const [translated] = localizeReport(report, 'pt-BR').findings.filter(f => f.id === id);
  assert.notEqual(translated.title, finding.title);
  assert.notEqual(translated.action, finding.action);
  assert.deepEqual(translated.evidence, ['tmp/: 1 arquivo']);
});

test('the CLI reports scratch folders it scanned', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reporelief-scratch-'));
  try {
    await mkdir(join(root, 'tmp'));
    await writeFile(join(root, 'tmp', 'dump.txt'), 'leftover\n');
    await mkdir(join(root, 'logs'));
    await writeFile(join(root, 'logs', '.gitkeep'), '');
    await writeFile(join(root, 'README.md'), '# Demo\n');
    const report = JSON.parse(execFileSync(process.execPath, [cli, root, '--json'], { encoding: 'utf8' }));
    assert.deepEqual(report.findings.find(f => f.id === id).evidence, ['tmp/: 1 file']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('scoped reviews exclude unrelated scratch paths and directory entries', () => {
  const report = analyze({}, ['tmp/a.log'], ['tmp/nested', 'tmp/a.log', 'logs/b.log'],
    undefined, undefined, { scoped: true, directories: new Set(['tmp/nested']) });
  assert.deepEqual(report.findings.find(f => f.id === id).evidence, ['tmp/: 1 file']);
});
