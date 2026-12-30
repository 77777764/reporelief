import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = fileURLToPath(new URL('../bin/reporelief.js', import.meta.url));
// Run the CLI as if stdout were a terminal.
const asTerminal = 'data:text/javascript,process.stdout.isTTY=true';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'reporelief-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'README.md'), '[guide](\x1b[31mabsent\x1b[0m.md)\n');
  return root;
}

function run(root, args, { terminal = false, noColor } = {}) {
  const env = { ...process.env };
  delete env.NO_COLOR;
  if (noColor !== undefined) env.NO_COLOR = noColor;
  const result = spawnSync(process.execPath, [...(terminal ? ['--import', asTerminal] : []), cli, root, ...args],
    { encoding: 'utf8', env });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

const outputs = [['--format', 'table'], ['--format', 'markdown'], ['--init-checklist']];

test('ANSI codes are removed by --no-color, NO_COLOR and a pipe', async t => {
  const root = await fixture(t);
  for (const args of outputs) {
    for (const [extra, options] of [
      [['--no-color'], { terminal: true }], [[], { terminal: true, noColor: '1' }], [[], {}]
    ]) {
      const output = run(root, [...args, ...extra], options);
      assert.match(output, /absent\.md/);
      assert.doesNotMatch(output, /\x1b|\[31m/);
    }
  }
});

test('a terminal without NO_COLOR gets the report unchanged', async t => {
  const root = await fixture(t);
  for (const noColor of [undefined, '']) {
    assert.match(run(root, ['--format', 'markdown'], { terminal: true, noColor }), /\x1b\[31mabsent/);
  }
});

test('--no-color also applies to --output', async t => {
  const root = await fixture(t);
  const target = join(root, 'plan.md');
  run(root, ['--no-color', '--output', target], { terminal: true });
  assert.doesNotMatch(await readFile(target, 'utf8'), /\x1b/);
});
