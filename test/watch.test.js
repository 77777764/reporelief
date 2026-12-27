import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { watchDirectories } from '../src/watch.js';

const cli = fileURLToPath(new URL('../bin/reporelief.js', import.meta.url));

async function until(check, message) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await sleep(50);
  }
  assert.fail(message);
}

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'reporelief-watch-')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  for (const path of ['docs', 'node_modules/pkg', '.git']) await mkdir(join(root, path), { recursive: true });
  return root;
}

// Start watching and wait until the events of the setup have settled.
async function start(t, root, options = {}) {
  let runs = 0;
  const { delay = 60 } = options;
  const watching = watchDirectories(root, {
    loadSkip: async () => (path, name) => ['node_modules', '.git'].includes(name),
    run: async () => { runs++; },
    ...options,
    delay
  });
  t.after(async () => { watching.close(); await watching.finished; });
  await sleep(340 + delay);
  return { ...watching, runs: () => runs };
}

test('a burst of saves in a watched directory causes one run', async t => {
  const root = await fixture(t);
  // A busy machine can pause between two saves. That must not end the burst.
  const delay = 1000;
  const watching = await start(t, root, { delay });
  const before = watching.runs();
  assert.ok(before >= 1);
  for (let i = 0; i < 5; i++) await writeFile(join(root, 'docs/guide.md'), `save ${i}`);
  await until(() => watching.runs() > before, 'no run after a save');
  await sleep(delay + 300);
  assert.equal(watching.runs(), before + 1);
});

test('changes inside ignored directories are not watched', async t => {
  const root = await fixture(t);
  const watching = await start(t, root);
  const before = watching.runs();
  await writeFile(join(root, 'node_modules/pkg/README.md'), 'x');
  await writeFile(join(root, '.git/index'), 'x');
  await sleep(400);
  assert.equal(watching.runs(), before);
});

test('new and replaced directories are watched', async t => {
  const root = await fixture(t);
  const watching = await start(t, root);
  const saveIn = async path => {
    await sleep(400);
    const before = watching.runs();
    await writeFile(join(root, path), String(before));
    await until(() => watching.runs() > before, `no run after ${path} changed`);
  };
  await mkdir(join(root, 'guides/setup'), { recursive: true });
  await saveIn('guides/setup/linux.md');
  await rename(join(root, 'guides'), join(root, 'old'));
  await mkdir(join(root, 'guides/setup'), { recursive: true });
  await saveIn('guides/setup/linux.md');
  await saveIn('old/setup/linux.md');
});

test('a change during a run starts one more run, never two at once', async t => {
  const root = await fixture(t);
  let active = 0, most = 0, runs = 0;
  let release;
  const watching = await start(t, root, {
    run: async () => {
      runs++;
      most = Math.max(most, ++active);
      if (runs === 1) await new Promise(done => { release = done; });
      active--;
    }
  });
  for (let i = 0; i < 3; i++) {
    await writeFile(join(root, 'README.md'), String(i));
    await sleep(120);
  }
  assert.equal(runs, 1);
  release();
  await until(() => runs === 2, 'the change was lost');
  await sleep(300);
  assert.equal(runs, 2);
  assert.equal(most, 1);
  watching.close();
  await writeFile(join(root, 'README.md'), 'after close');
  await sleep(200);
  assert.equal(runs, 2);
});

test('a failed run ends the watch with its error', async t => {
  const root = await fixture(t);
  const { finished } = watchDirectories(root, { loadSkip: async () => () => false, run: async () => { throw new Error('broken'); } });
  await assert.rejects(finished, /broken/);
});

test('--watch refreshes the table, follows config changes and stops on Ctrl+C', async t => {
  const root = await fixture(t);
  await writeFile(join(root, 'README.md'), 'Setup, testing and usage\n[guide](absent.md)');
  const child = spawn(process.execPath, [cli, root, '--watch'], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  let output = '';
  child.stdout.setEncoding('utf8').on('data', text => { output += text; });
  child.stderr.setEncoding('utf8').on('data', text => { output += text; });
  const next = async (action, expected, message) => {
    await until(() => output.includes('Press Ctrl+C'), 'the first audit did not finish');
    await sleep(300);
    output = '';
    await action();
    await until(() => expected.test(output) && output.includes('Press Ctrl+C'), message);
  };
  await until(() => output.includes('Press Ctrl+C'), 'no first audit');
  assert.match(output, /Priority {2}Finding/);
  assert.match(output, /absent\.md/);
  assert.ok(!output.includes('\x1b'), 'a pipe must not receive terminal codes');

  await next(() => writeFile(join(root, 'README.md'), 'Setup, testing and usage\n[guide](other.md)'), /other\.md/, 'the edit was not audited');
  const config = join(root, '.reporeliefrc.json');
  await next(() => writeFile(config, '{ broken'), /invalid JSON/, 'the config error was not shown');
  await next(() => writeFile(config, '{"severity":{"docs.link":"off"}}'), /Priority/, 'the fixed config was not used');
  assert.doesNotMatch(output, /other\.md/);

  const closed = once(child, 'close');
  child.kill('SIGINT');
  const [code, signal] = await closed;
  // Windows ends the process instead of delivering the signal.
  if (process.platform !== 'win32') assert.deepEqual([code, signal], [0, null]);
});

test('--watch rejects options that write files or set an exit code', () => {
  for (const args of [['--init'], ['--init-checklist'], ['--fix-links'], ['--output', 'x.md'], ['--fail-on', 'high'],
    ['--min-score', '80'], ['--json'], ['--format', 'sarif'], ['--format', 'html']]) {
    const result = spawnSync(process.execPath, [cli, '.', '--watch', ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, /--watch/);
  }
  const missing = spawnSync(process.execPath, [cli, 'absent-directory', '--watch'], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
});
