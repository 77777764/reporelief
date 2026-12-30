import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from '../src/analyze.js';
import { safeFixes } from '../src/fix-safe.js';

const cli = fileURLToPath(new URL('../bin/reporelief.js', import.meta.url));
const fixesFor = files => safeFixes(analyze(files, [], Object.keys(files), new Map(), undefined, { includeLocations: true }).findings, files);

test('missing .gitignore patterns and final newlines become appends', () => {
  const files = {
    '.gitignore': 'dist/\n',
    'notes.md': '# Notes',
    'windows.txt': 'one\r\ntwo',
    'done.txt': 'ok\n',
    'empty.txt': ''
  };
  const fixes = fixesFor(files);
  assert.deepEqual(fixes.map(fix => fix.path), ['.gitignore', 'notes.md', 'windows.txt']);
  const [gitignore, notes, windows] = fixes;
  assert.ok(gitignore.after.startsWith('dist/\n'));
  for (const pattern of ['.DS_Store', 'Thumbs.db', 'node_modules/', '.env']) assert.match(gitignore.after, new RegExp(`^${pattern.replace('.', '\\.')}$`, 'm'));
  assert.equal(notes.after, '# Notes\n');
  assert.equal(windows.after, 'one\r\ntwo\r\n');
  for (const fix of fixes) assert.ok(fix.after.startsWith(fix.before), fix.path);
});

test('a .gitignore without its final newline gets one before the patterns, and only one fix', () => {
  const fixes = fixesFor({ '.gitignore': 'dist/', 'README.md': 'Setup Usage Testing\n' });
  assert.deepEqual(fixes.map(fix => fix.path), ['.gitignore']);
  assert.match(fixes[0].after, /^dist\/\n\.DS_Store\n/);
  const crlf = fixesFor({ '.gitignore': 'dist/\r\nbuild/' })[0];
  assert.match(crlf.after, /^dist\/\r\nbuild\/\r\n\.DS_Store\r\n/);
});

test('fixes follow the audit: a rule set to off or an ignored path is left alone', () => {
  const files = {
    '.gitignore': 'dist/\n',
    'notes.md': '# Notes',
    'legacy/old.md': '# Old',
    '.reporeliefrc.json': JSON.stringify({ ignore: ['legacy'], severity: { 'files.gitignore': 'off' } }) + '\n'
  };
  assert.deepEqual(fixesFor(files).map(fix => fix.path), ['notes.md']);
  assert.deepEqual(fixesFor({ '.gitignore': '.DS_Store\nThumbs.db\nnode_modules/\n.env\n', 'a.md': 'x\n' }), []);
});

async function repo(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'reporelief-fix-safe-')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  await mkdir(join(root, 'docs'));
  await writeFile(join(root, '.gitignore'), 'dist/');
  await writeFile(join(root, 'docs/guide.md'), '# Guide');
  await writeFile(join(root, 'README.md'), 'Setup Usage Testing\n');
  return root;
}
// A refused option must exit at once; a watch that starts would otherwise never return.
const run = (root, ...args) => spawnSync(process.execPath, [cli, root, '--fix-safe', ...args], { encoding: 'utf8', timeout: 20000 });

test('CLI previews by default, writes with --write, and has nothing left on a second run', async t => {
  const root = await repo(t);
  for (const args of [[], ['--dry-run']]) {
    const preview = run(root, ...args);
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(preview.stdout, /^--- a\/\.gitignore$/m);
    assert.match(preview.stdout, /^\+\.DS_Store$/m);
    assert.match(preview.stdout, /^--- a\/docs\/guide\.md$/m);
    assert.match(preview.stderr, /Dry run: 2 files can be fixed\. Add --write to edit the files\./);
    assert.equal(await readFile(join(root, '.gitignore'), 'utf8'), 'dist/');
    assert.equal(await readFile(join(root, 'docs/guide.md'), 'utf8'), '# Guide');
  }
  const written = run(root, '--write');
  assert.equal(written.status, 0, written.stderr);
  assert.match(written.stderr, /Fixed 2 files\./);
  assert.equal(await readFile(join(root, 'docs/guide.md'), 'utf8'), '# Guide\n');
  assert.equal(await readFile(join(root, '.gitignore'), 'utf8'), 'dist/\n.DS_Store\nThumbs.db\nnode_modules/\n.env\n');
  const again = run(root);
  assert.equal(again.stdout, '');
  assert.match(again.stderr, /Dry run: 0 files can be fixed\.$/m);
});

test('CLI refuses --fix-safe beside other modes and report options', async t => {
  const root = await repo(t);
  for (const [args, message] of [
    [['--fix-links'], /--fix-links and --fix-safe cannot be used together/],
    [['--json'], /--json and --fix-safe cannot be used together/],
    [['--dry-run', '--write'], /--dry-run and --write cannot be used together/],
    [['--watch'], /--fix-safe and --watch cannot be used together/],
    [['--init'], /--fix-safe and --init cannot be used together/]
  ]) {
    const result = run(root, ...args);
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, message, args.join(' '));
  }
  const orphan = spawnSync(process.execPath, [cli, root, '--write'], { encoding: 'utf8' });
  assert.equal(orphan.status, 1);
  assert.match(orphan.stderr, /--dry-run and --write require --fix-links or --fix-safe/);
  assert.equal(await readFile(join(root, '.gitignore'), 'utf8'), 'dist/');
});

test('the preview is a unified diff of the append, with three lines of context', async () => {
  const { appendDiff } = await import('../src/fix-safe.js');
  assert.equal(appendDiff({ path: 'a.txt', before: '1\n2\n3\n4\n5', after: '1\n2\n3\n4\n5\n' }),
    '--- a/a.txt\n+++ b/a.txt\n@@ -2,4 +2,4 @@\n 2\n 3\n 4\n-5\n\\ No newline at end of file\n+5\n');
  assert.equal(appendDiff({ path: '.gitignore', before: 'a\nb\n', after: 'a\nb\n.env\n' }),
    '--- a/.gitignore\n+++ b/.gitignore\n@@ -1,2 +1,3 @@\n a\n b\n+.env\n');
  assert.equal(appendDiff({ path: '.gitignore', before: '', after: '.env\n' }),
    '--- a/.gitignore\n+++ b/.gitignore\n@@ -0,0 +1,1 @@\n+.env\n');
});
