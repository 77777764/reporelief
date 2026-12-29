import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { copyText } from '../src/clipboard.js';

// Record the commands instead of running them, so tests leave the clipboard alone.
function copy(platform, env, results = {}) {
  const calls = [];
  const ok = copyText('ölçü ✓\n', { platform, env, run(command, args, options) {
    calls.push({ command, args, options });
    return results[command] ?? { status: 0 };
  } });
  return { ok, calls, commands: calls.map(call => call.command) };
}
const missing = { error: Object.assign(new Error('not found'), { code: 'ENOENT' }), status: null };

test('each platform uses its own clipboard command', () => {
  const mac = copy('darwin', { LANG: 'C' });
  assert.deepEqual(mac.commands, ['pbcopy']);
  assert.equal(mac.calls[0].options.env.LC_CTYPE, 'UTF-8');
  assert.equal(mac.calls[0].options.input.toString('utf8'), 'ölçü ✓\n');

  const windows = copy('win32', { SystemRoot: 'D:\\Windows' });
  assert.deepEqual(windows.commands, ['D:\\Windows\\System32\\clip.exe']);
  assert.equal(windows.calls[0].options.input.toString('utf16le'), 'ölçü ✓\n');

  assert.deepEqual(copy('linux', {}).calls[0].args, ['-selection', 'clipboard']);
  assert.deepEqual(copy('linux', { WAYLAND_DISPLAY: 'wayland-0' }).commands, ['wl-copy']);
  for (const { calls } of [mac, windows]) assert.deepEqual(calls[0].options.stdio, ['pipe', 'ignore', 'ignore']);
});

test('the next command is tried when one is missing or fails', () => {
  const env = { WAYLAND_DISPLAY: 'wayland-0' };
  const fallback = copy('linux', env, { 'wl-copy': missing, xclip: { status: 1 } });
  assert.deepEqual(fallback.commands, ['wl-copy', 'xclip', 'xsel']);
  assert.equal(fallback.ok, true);
  assert.equal(copy('linux', env, { 'wl-copy': missing, xclip: missing, xsel: { status: 1 } }).ok, false);
});

const cli = fileURLToPath(new URL('../bin/reporelief.js', import.meta.url));

test('--copy without a clipboard command keeps the report and the exit status', { skip: process.platform === 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'reporelief-'));
  try {
    await writeFile(join(root, 'README.md'), '# Sample\n');
    const run = (...args) => spawnSync(process.execPath, [cli, root, ...args], { encoding: 'utf8', env: { ...process.env, PATH: root } });
    for (const args of [[], ['--json'], ['--init-checklist'], ['--fail-on', 'high']]) {
      const plain = run(...args);
      const copied = run(...args, '--copy');
      assert.equal(copied.stdout, plain.stdout);
      assert.equal(copied.status, plain.status);
      assert.match(copied.stderr, /^Report not copied: no working clipboard command found/);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('--copy passes the printed report to the clipboard command', { skip: process.platform === 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'reporelief-'));
  try {
    await writeFile(join(root, 'README.md'), '# Sample\n');
    const command = process.platform === 'darwin' ? 'pbcopy' : 'xclip';
    await writeFile(join(root, command), `#!/bin/sh\n/bin/cat > "${root}/copied.txt"\n`, { mode: 0o755 });
    const env = { ...process.env, PATH: root, WAYLAND_DISPLAY: '' };
    const { stdout, stderr, status } = spawnSync(process.execPath, [cli, root, '--copy', '--score'], { encoding: 'utf8', env });
    assert.equal(status, 0);
    assert.equal(stderr, 'Report copied to the clipboard.\n');
    assert.equal(await readFile(join(root, 'copied.txt'), 'utf8'), stdout);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('--copy is rejected with modes that print no report', () => {
  for (const mode of ['--init', '--fix-links', '--watch']) {
    const { status, stderr } = spawnSync(process.execPath, [cli, mode, '--copy'], { encoding: 'utf8' });
    assert.equal(status, 1);
    assert.match(stderr, new RegExp(`--copy and ${mode} cannot be used together`));
  }
});
