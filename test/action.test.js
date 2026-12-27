import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const action = fileURLToPath(new URL('../scripts/action.mjs', import.meta.url));

test('the audit action exports reports independently of the finding threshold', async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'reporelief-action-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const workspace = join(temp, 'workspace');
  const output = join(temp, 'output');
  const fixture = join(workspace, 'fixture');
  await mkdir(fixture, { recursive: true });
  await writeFile(join(fixture, 'README.md'), '# Project\n');
  const run = (directory, format, threshold = '') => spawnSync(process.execPath, [action], {
    encoding: 'utf8',
    env: {
      ...process.env, GITHUB_WORKSPACE: workspace, RUNNER_TEMP: temp, GITHUB_OUTPUT: output,
      REPORELIEF_DIRECTORY: directory, REPORELIEF_FORMAT: format, REPORELIEF_FAIL_ON: threshold,
    },
  });

  const json = run('fixture', 'json');
  assert.equal(json.status, 0, json.stderr);
  const jsonPath = (await readFile(output, 'utf8')).trim().slice('report='.length);
  assert.ok(JSON.parse(await readFile(jsonPath, 'utf8')).findings.length > 0);

  const gated = run('fixture', 'sarif', 'low');
  assert.equal(gated.status, 2, gated.stderr);
  const reports = await readFile(output, 'utf8');
  const sarifPath = reports.trim().split('\n').at(-1).slice('report='.length);
  assert.equal(JSON.parse(await readFile(sarifPath, 'utf8')).version, '2.1.0');

  const outside = run('..', 'json');
  assert.equal(outside.status, 1);
  assert.match(outside.stderr, /inside the GitHub workspace/);
  assert.equal(await readFile(output, 'utf8'), reports);
});
