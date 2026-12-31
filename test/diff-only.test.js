import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cli = resolve('bin/reporelief.js');

function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });
}

test('--diff-only scopes checks to modified and staged files in Git', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reporelief-diff-only-'));
  try {
    git(dir, 'init');
    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(join(dir, 'README.md'), '# Demo\n\n## Setup\nRun it.\n\n## Testing\nTest it.\n\n## Usage\nUse it.\n');
    writeFileSync(join(dir, 'docs/untouched.md'), 'Broken [link](missing-untouched.md)\n');
    writeFileSync(join(dir, 'docs/staged.md'), 'Clean doc.\n');
    writeFileSync(join(dir, 'docs/unstaged.md'), 'Clean doc.\n');
    git(dir, 'add', '.');
    git(dir, 'commit', '-m', 'init');

    // Modify one staged file and one unstaged file with broken links
    writeFileSync(join(dir, 'docs/staged.md'), 'Broken [staged](missing-staged.md)\n');
    git(dir, 'add', 'docs/staged.md');
    writeFileSync(join(dir, 'docs/unstaged.md'), 'Broken [unstaged](missing-unstaged.md)\n');

    const res = spawnSync(process.execPath, [cli, dir, '--diff-only', '--json'], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    const report = JSON.parse(res.stdout);
    const linkFindings = report.findings.filter(f => f.id.startsWith('docs.link:'));
    assert.equal(linkFindings.length, 2, 'expected docs.link findings only for modified/staged docs');
    const evidenceText = linkFindings.flatMap(f => f.evidence).join('\n');
    assert.match(evidenceText, /docs\/staged\.md/);
    assert.match(evidenceText, /docs\/unstaged\.md/);
    assert.doesNotMatch(evidenceText, /docs\/untouched\.md/);
    assert.ok(!report.findings.some(f => ['docs.readme', 'docs.setup', 'docs.orphan'].includes(f.id)));

    // These files exceed the full scan's byte cap and have no working-tree changes.
    for (let index = 0; index < 42; index++) {
      writeFileSync(join(dir, 'bulk-' + index + '.txt'), 'x'.repeat(500000));
    }
    const full = spawnSync(process.execPath, [cli, dir, '--json'], { encoding: 'utf8' });
    assert.equal(full.status, 1, full.stderr);
    assert.match(full.stderr, /20 MB/);
    const scoped = spawnSync(process.execPath, [cli, dir, '--diff-only', '--json'], { encoding: 'utf8' });
    assert.equal(scoped.status, 0, scoped.stderr);
    assert.deepEqual(JSON.parse(scoped.stdout), report);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--diff-only falls back gracefully outside a Git repository', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reporelief-nogit-'));
  try {
    writeFileSync(join(dir, 'README.md'), '# Demo\n');
    const res = spawnSync(process.execPath, [cli, dir, '--diff-only', '--json'], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stderr, /Git repository/i);
    const report = JSON.parse(res.stdout);
    assert.ok(Array.isArray(report.findings));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--diff-only inventories Git changes without executing configured filters', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reporelief-diff-filters-'));
  try {
    git(dir, 'init');
    writeFileSync(join(dir, '.gitattributes'), '*.md filter=probe\n');
    writeFileSync(join(dir, 'README.md'), '# Sample\n');
    git(dir, 'add', '.');
    git(dir, 'commit', '-m', 'init');
    git(dir, 'config', 'filter.probe.clean', 'echo called > filter-called.txt; cat');
    git(dir, 'config', 'filter.probe.process', 'echo called > filter-called.txt; cat');
    git(dir, 'config', 'filter.probe.required', 'true');
    writeFileSync(join(dir, 'README.md'), '# Changed\n\n[Missing](missing.md)\n');
    const scan = spawnSync(process.execPath, [cli, dir, '--diff-only', '--json'], { encoding: 'utf8' });
    assert.equal(scan.status, 0, scan.stderr);
    assert.ok(JSON.parse(scan.stdout).findings.some(f => f.id.startsWith('docs.link:README.md:')));
    assert.ok(!existsSync(join(dir, 'filter-called.txt')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--only-changed BASE scans branch files under the selected directory, keeping link targets and renames', t => {
  const root = mkdtempSync(join(tmpdir(), 'reporelief-branch-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-q');
  const dir = join(root, 'docs');
  mkdirSync(dir);
  writeFileSync(join(dir, 'old.md'), 'Keep this text for rename detection.\n');
  writeFileSync(join(dir, 'reference.md'), '[unrelated](absent.md)\n');
  writeFileSync(join(dir, 'removed.md'), 'Remove me.\n');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'base');
  git(root, 'branch', 'base');
  git(root, 'mv', 'docs/old.md', 'docs/new name.md');
  git(root, 'rm', '-q', 'docs/removed.md');
  writeFileSync(join(root, 'outside.md'), '[outside](missing.md)\n');
  writeFileSync(join(dir, 'guide.md'), '[ok](reference.md)\n[move](old.md)\n');
  writeFileSync(join(dir, 'ignored.md'), '[ignored](absent.md)\n');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'branch');
  writeFileSync(join(dir, 'reference.md'), '[uncommitted](absent.md)\n');

  const scan = (...args) => spawnSync(process.execPath, [cli, dir, '--json', ...args], { encoding: 'utf8' });
  const branch = scan('--only-changed', 'base', '--ignore', 'ignored.md');
  assert.equal(branch.status, 0, branch.stderr);
  const report = JSON.parse(branch.stdout);
  assert.equal(report.summary.files, 2);
  assert.deepEqual(report.changePlan.changed.sort(), ['guide.md', 'new name.md', 'removed.md']);
  const links = report.findings.filter(f => f.id.startsWith('docs.link:'));
  assert.equal(links.length, 1);
  assert.match(links[0].action, /Git rename suggestion: new name\.md/);
  const none = scan('--only-changed=HEAD');
  assert.equal(none.status, 0, none.stderr);
  assert.equal(JSON.parse(none.stdout).summary.files, 0);
  assert.equal(scan('--only-changed', 'no-such-base').status, 1);
});

test('--only-changed without a revision compares tracked contents to HEAD', t => {
  const dir = mkdtempSync(join(tmpdir(), 'reporelief-head-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-q');
  writeFileSync(join(dir, 'one.md'), 'original');
  writeFileSync(join(dir, 'two.md'), 'original');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'base');
  writeFileSync(join(dir, 'one.md'), 'staged');
  git(dir, 'add', 'one.md');
  writeFileSync(join(dir, 'one.md'), 'original');
  writeFileSync(join(dir, 'two.md'), 'unstaged');
  writeFileSync(join(dir, 'three.md'), 'untracked');
  const scan = spawnSync(process.execPath, [cli, dir, '--only-changed', '--json'], { encoding: 'utf8' });
  assert.equal(scan.status, 0, scan.stderr);
  assert.deepEqual(JSON.parse(scan.stdout).changePlan.changed, ['two.md']);
});

test('--only-changed warns and audits all files without a Git work tree or executable', t => {
  const dir = mkdtempSync(join(tmpdir(), 'reporelief-no-git-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'guide.md'), '[broken](missing.md)\n');
  for (const env of [process.env, { ...process.env, PATH: dir }]) {
    const scan = spawnSync(process.execPath, [cli, dir, '--json', '--only-changed', 'base'], { env, encoding: 'utf8' });
    assert.equal(scan.status, 0, scan.stderr);
    assert.match(scan.stderr, /--only-changed.*auditing all files/);
    assert.equal(JSON.parse(scan.stdout).summary.files, 1);
  }
});

test('--only-changed rejects conflicting modes and invalid revision options', () => {
  for (const args of [['--diff-only'], ['--changed', 'HEAD'], ['--init'], ['--fix-safe'], ['--fix-links'],
    ['--list-rules'], ['--init-checklist']]) {
    const scan = spawnSync(process.execPath, [cli, '--only-changed', ...args], { encoding: 'utf8' });
    assert.equal(scan.status, 1);
    assert.match(scan.stderr, /cannot be used together/);
  }
  for (const flag of ['--only-changed=-bad', '--only-changed=']) {
    const scan = spawnSync(process.execPath, [cli, flag], { encoding: 'utf8' });
    assert.equal(scan.status, 1);
    assert.match(scan.stderr, /requires a git revision/);
  }
});

test('--only-changed includes staged additions when there is no first commit', t => {
  const dir = mkdtempSync(join(tmpdir(), 'reporelief-new-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-q');
  writeFileSync(join(dir, 'added.md'), '# New');
  git(dir, 'add', 'added.md');
  writeFileSync(join(dir, 'untouched.md'), '# Ignored');
  const scan = spawnSync(process.execPath, [cli, dir, '--json', '--only-changed'], { encoding: 'utf8' });
  assert.equal(scan.status, 0, scan.stderr);
  assert.deepEqual(JSON.parse(scan.stdout).changePlan.changed, ['added.md']);
});
