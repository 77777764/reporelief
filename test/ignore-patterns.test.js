import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { analyze } from '../src/analyze.js';
import { analyze as browserAnalyze } from '../docs/analyze.js';
import { parseConfig, parseIgnoreFile } from '../src/config.js';

const cli = fileURLToPath(new URL('../bin/reporelief.js', import.meta.url));
const debt = report => report.findings.filter(f => f.id.startsWith('debt:')).map(f => f.id).sort();

test('the ignore file holds one pattern per line, with comments and folder slashes', () => {
  assert.deepEqual(parseIgnoreFile(''), []);
  assert.deepEqual(parseIgnoreFile(undefined), []);
  assert.deepEqual(parseIgnoreFile([
    '# generated code',
    '',
    'dist/',
    '  **/fixtures  ',
    '\\#notes.md',
    'docs/*.draft.md'
  ].join('\r\n')), ['dist', '**/fixtures', '#notes.md', 'docs/*.draft.md']);
});

test('extra patterns add to the config ignore list and are validated the same way', () => {
  const config = parseConfig(JSON.stringify({ ignore: ['vendor'] }), ['dist', '**/fixtures']);
  for (const path of ['vendor/a.js', 'dist/b.js', 'src/fixtures/c.js', 'fixtures/d.js']) assert.ok(config.ignored(path), path);
  for (const path of ['src/dist/e.js', 'src/a.js']) assert.ok(!config.ignored(path), path);
  for (const bad of ['../outside', '/abs', 'a\\b', '', 'a//b'])
    assert.throws(() => parseConfig(undefined, [bad]), /repo-relative glob/, JSON.stringify(bad));
});

test('the engine reads .reporeliefignore from the supplied files, and both engines agree', () => {
  const files = {
    'src/a.js': '// TODO: a',
    'generated/b.js': '// TODO: b',
    'legacy/c.js': '// TODO: c',
    '.reporeliefignore': '# built\ngenerated/\n',
    '.reporeliefrc.json': JSON.stringify({ ignore: ['legacy'] })
  };
  assert.deepEqual(debt(analyze(files)), ['debt:src/a.js']);
  assert.deepEqual(browserAnalyze(files), analyze(files));
  const { '.reporeliefignore': _, ...without } = files;
  assert.deepEqual(debt(analyze(without)), ['debt:generated/b.js', 'debt:src/a.js']);
});

async function repo(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'reporelief-ignore-')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  for (const dir of ['src', 'gen', 'third_party']) await mkdir(join(root, dir));
  await writeFile(join(root, 'src/a.js'), '// TODO: a\n');
  await writeFile(join(root, 'gen/b.js'), '// TODO: b\n');
  await writeFile(join(root, 'third_party/c.js'), '// TODO: c\n');
  return root;
}

const scan = (root, ...args) => spawnSync(process.execPath, [cli, root, '--json', '--only', 'debt', ...args], { encoding: 'utf8' });
const ids = result => JSON.parse(result.stdout).findings.map(f => f.id).sort();

test('CLI --ignore and .reporeliefignore leave paths out, together and repeatably', async t => {
  const root = await repo(t);
  assert.deepEqual(ids(scan(root)), ['debt:gen/b.js', 'debt:src/a.js', 'debt:third_party/c.js']);
  assert.deepEqual(ids(scan(root, '--ignore', 'gen/')), ['debt:src/a.js', 'debt:third_party/c.js']);
  assert.deepEqual(ids(scan(root, '--ignore', 'gen', '--ignore', 'third_*')), ['debt:src/a.js']);
  await writeFile(join(root, '.reporeliefignore'), '# vendored\nthird_party/\n');
  assert.deepEqual(ids(scan(root)), ['debt:gen/b.js', 'debt:src/a.js']);
  assert.deepEqual(ids(scan(root, '--ignore', 'gen')), ['debt:src/a.js']);
});

test('CLI --exclude is a repeatable alias for --ignore', async t => {
  const root = await repo(t);
  assert.deepEqual(ids(scan(root, '--exclude', 'gen/')), ['debt:src/a.js', 'debt:third_party/c.js']);
  assert.deepEqual(ids(scan(root, '--exclude', 'gen', '--exclude', 'third_*')), ['debt:src/a.js']);
  assert.deepEqual(ids(scan(root, '--ignore', 'gen', '--exclude', 'third_*')), ['debt:src/a.js']);
  const bad = scan(root, '--exclude', '../x');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /--exclude requires a repo-relative glob/);
  for (const args of [['--init'], ['--list-rules']]) {
    const result = spawnSync(process.execPath, [cli, ...(args[0] === '--list-rules' ? [] : [root]), ...args, '--exclude', 'gen'], { encoding: 'utf8' });
    assert.equal(result.status, 1, args[0]);
    assert.match(result.stderr, /--exclude and --(?:init|list-rules) cannot be used together/);
  }
});

test('CLI refuses invalid patterns and --ignore where it has no effect', async t => {
  const root = await repo(t);
  for (const pattern of ['../x', '/abs', '']) {
    const result = scan(root, '--ignore', pattern);
    assert.equal(result.status, 1, pattern);
    assert.match(result.stderr, /--ignore requires a repo-relative glob/);
  }
  await writeFile(join(root, '.reporeliefignore'), '../outside\n');
  const bad = scan(root);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /\.reporeliefignore: ignore pattern must be a repo-relative glob: \.\.\/outside/);
  for (const args of [['--init'], ['--list-rules']]) {
    const result = spawnSync(process.execPath, [cli, ...(args[0] === '--list-rules' ? [] : [root]), ...args, '--ignore', 'gen'], { encoding: 'utf8' });
    assert.equal(result.status, 1, args[0]);
    assert.match(result.stderr, /--ignore and --(?:init|list-rules) cannot be used together/);
  }
});

test('--watch passes --ignore on and follows .reporeliefignore edits', async t => {
  const root = await repo(t);
  await writeFile(join(root, '.reporeliefignore'), '.reporeliefignore\n');
  const child = spawn(process.execPath, [cli, root, '--watch', '--only', 'debt', '--ignore', 'gen'], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  let output = '';
  child.stdout.setEncoding('utf8').on('data', text => { output += text; });
  child.stderr.setEncoding('utf8').on('data', text => { output += text; });
  const until = async (check, message) => {
    for (let i = 0; i < 200 && !check(); i++) await sleep(50);
    assert.ok(check(), message);
  };
  await until(() => output.includes('Press Ctrl+C'), 'no first audit');
  assert.match(output, /third_party\/c\.js/);
  assert.doesNotMatch(output, /gen\/b\.js/);
  await sleep(300);
  output = '';
  await writeFile(join(root, '.reporeliefignore'), 'third_party\n');
  await until(() => output.includes('Press Ctrl+C'), 'the ignore file edit was not audited');
  assert.doesNotMatch(output, /third_party\/c\.js/);
  assert.doesNotMatch(output, /gen\/b\.js/);
  assert.match(output, /src\/a\.js/);
});
