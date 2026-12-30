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

const names = ['CONTRIBUTING.md', 'SECURITY.md', 'CODE_OF_CONDUCT.md'];
const ids = ['community.contributing', 'community.security', 'community.code-of-conduct'];
const findings = files => analyze(files).findings.filter(f => ids.includes(f.id));
const present = prefix => Object.fromEntries(names.map(name => [prefix + name, '# Policy']));

test('missing community documents produce independent low-priority suggestions', () => {
  const report = findings({});
  assert.deepEqual(report.map(f => f.id), ids);
  assert.ok(report.every(f => f.priority === 'low'));
  for (const [index, item] of report.entries()) assert.ok(item.evidence.some(e => e.includes(names[index])));
});

test('recognizes root and .github placements, including normalized paths', () => {
  for (const prefix of ['', '.github/', '.github\\']) assert.deepEqual(findings(present(prefix)), []);
  assert.deepEqual(findings({ 'CONTRIBUTING.md': '', '.github/SECURITY.md': '' }).map(f => f.id), [ids[2]]);
  assert.deepEqual(findings(present('docs/')).map(f => f.id), ids);
});

test('rule settings honor root-file ignores, excluded alternatives and severity overrides', () => {
  const files = {
    '.github/CODE_OF_CONDUCT.md': '',
    '.reporeliefrc.json': JSON.stringify({
      ignore: ['CONTRIBUTING.md', '.github'],
      severity: { [ids[1]]: 'high', [ids[2]]: 'off' }
    })
  };
  assert.deepEqual(findings(files).map(f => [f.id, f.priority]), [[ids[1], 'high']]);
  assert.deepEqual(browserAnalyze(files), analyze(files));
  assert.notEqual(localizeReport(analyze(files), 'pt-BR').findings.find(f => f.id === ids[1]).action, findings(files)[0].action);
  assert.deepEqual(findings({ '.github/CODE_OF_CONDUCT.md': '', '.reporeliefrc.json': JSON.stringify({ ignore: ['.github'] }) }).map(f => f.id), ids);
});


test('CLI sees root and .github files and applies config thresholds', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reporelief-community-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, '.github'));
  await writeFile(join(root, 'CONTRIBUTING.md'), '');
  await writeFile(join(root, '.github/SECURITY.md'), '');
  await mkdir(join(root, 'CODE_OF_CONDUCT.md'));
  await writeFile(join(root, '.reporeliefrc.json'), JSON.stringify({
    severity: {
      [ids[2]]: 'high', 'ci.missing': 'off', 'docs.readme': 'off', 'license.missing': 'off',
      'community.pr-template': 'off', 'community.issue-template': 'off'
    }
  }) + '\n');
  const args = [fileURLToPath(new URL('../bin/reporelief.js', import.meta.url)), root, '--json', '--fail-on', 'high'];
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(result.status, 2, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).findings.map(f => [f.id, f.priority]), [[ids[2], 'high']]);
  await writeFile(join(root, '.github/CODE_OF_CONDUCT.md'), '');
  const complete = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(complete.status, 0, complete.stderr);
  assert.deepEqual(JSON.parse(complete.stdout).findings, []);
});
