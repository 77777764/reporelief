import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyze } from '../src/analyze.js';
import { localizeReport } from '../docs/i18n.js';

const report = (files, currentYear = 2026) => analyze(files, [], undefined, undefined, undefined, { currentYear });
const found = (rule, files, currentYear) => report(files, currentYear).findings.filter(f => f.id.startsWith(`${rule}:`));
const evidence = (...args) => found(...args).flatMap(f => f.evidence);
const pkg = (name, version) => JSON.stringify({ name, version });

test('an ended copyright range is reported at its line', () => {
  const files = { LICENSE: 'MIT License\n\nCopyright (c) 2021-2024 Ada\n', 'README.md': '# Tool\n\n© 2019 – 2025 Ada' };
  assert.deepEqual(evidence('docs.copyright', files), ['LICENSE:3: 2021-2024', 'README.md:3: 2019 – 2025']);
  assert.equal(found('docs.copyright', files)[0].priority, 'low');
  assert.deepEqual(evidence('docs.copyright', files, 2024), []);
  assert.deepEqual(analyze(files).findings.filter(f => f.id.startsWith('docs.copyright')), [], 'no year, no check');
});

test('current, open and single years and other text are not outdated ranges', () => {
  for (const text of [
    'Copyright (c) 2021-2026 Ada',
    'Copyright (c) 2021-2027 Ada',
    'Copyright (c) 2021-present Ada',
    'Copyright (c) 2021 Ada',
    'Copyright (c) 2010-2015 Vendor\nCopyright (c) 2026 Ada',
    'Copyright (c) 2010-2015 Vendor\nCopyright (c) 2021 Ada',
    'Copyright (c) 2010-2015 Vendor\nCopyright (c) 2021-present Ada',
    'Supported in 2021-2024.',
    'Copyright [yyyy] [name of copyright owner]'
  ]) assert.deepEqual(evidence('docs.copyright', { LICENSE: text }), [], text);
  assert.deepEqual(evidence('docs.copyright', { 'vendor/x/LICENSE': 'Copyright 2010-2015 Vendor', 'src/a.js': '// Copyright 2010-2015' }), []);
});

test('install examples and badges are compared with package.json', () => {
  const files = {
    'package.json': pkg('tool', '2.1.0'),
    'packages/ui/package.json': pkg('@acme/ui', '1.4.0'),
    'README.md': [
      '![version](https://img.shields.io/badge/version-v2.0.0-blue)',
      '```sh', 'npm install tool@2.0.0', 'yarn add @acme/ui@1.3.9 tool@2.1.0', '```',
      '<script src="https://unpkg.com/tool@1.0.0/dist/tool.js"></script>'
    ].join('\n'),
    'docs/setup.md': 'Run `npx tool@2.0.0-beta.1 init`.'
  };
  assert.deepEqual(evidence('docs.version', files), [
    'README.md:1: 2.0.0 -> 2.1.0',
    'README.md:3: tool@2.0.0 -> 2.1.0',
    'README.md:4: @acme/ui@1.3.9 -> 1.4.0',
    'README.md:6: tool@1.0.0 -> 2.1.0',
    'docs/setup.md:1: tool@2.0.0-beta.1 -> 2.1.0'
  ]);
  assert.equal(new Set(report(files).findings.map(f => f.id)).size, report(files).findings.length);
});

test('correct, unpinned and intentional old versions are not findings', () => {
  for (const [path, text] of [
    ['README.md', 'npm install tool@2.1.0'],
    ['README.md', 'npm install tool'],
    ['README.md', 'npm install tool@latest tool@2 tool@^1.0.0'],
    ['README.md', 'npm install other@1.0.0 my-tool@1.0.0 @acme/tool@1.0.0'],
    ['README.md', 'Fixed in tool@1.0.0.'],
    ['README.md', 'https://img.shields.io/badge/version-2.1.0-blue https://img.shields.io/badge/node-22.0.0-green'],
    ['packages/ui/README.md', 'https://img.shields.io/badge/version-1.0.0-blue'],
    ['CHANGELOG.md', 'npm install tool@1.0.0'],
    ['docs/migration-v2.md', 'npm install tool@1.0.0'],
    ['docs/releases/1.0.md', 'npm install tool@1.0.0'],
    ['src/install.js', '// npm install tool@1.0.0']
  ]) assert.deepEqual(evidence('docs.version', { 'package.json': pkg('tool', '2.1.0'), [path]: text }), [], `${path}: ${text}`);

  for (const manifest of [pkg('tool', '3.0.0-beta.1'), pkg('tool', '0.0.0'), pkg('tool'), '{', 'null', '[]']) {
    assert.deepEqual(evidence('docs.version', { 'package.json': manifest, 'README.md': 'npm i tool@1.0.0' }), [], manifest);
  }
  assert.deepEqual(evidence('docs.version', {
    'a/package.json': pkg('tool', '1.0.0'), 'b/package.json': pkg('tool', '2.0.0'), 'README.md': 'npm i tool@0.9.0'
  }), [], 'two packages with one name');
});

test('both rules can be configured and are translated', () => {
  const files = { 'package.json': pkg('tool', '2.0.0'), 'README.md': 'npm i tool@1.0.0 tool@1.0.0', LICENSE: 'Copyright 2020-2021 Ada' };
  assert.equal(found('docs.version', files).length, 1);
  const pt = localizeReport(report(files), 'pt-BR').findings;
  for (const [i, item] of report(files).findings.entries()) {
    assert.notEqual(pt[i].title, item.title);
    assert.notEqual(pt[i].action, item.action);
  }
  const severity = JSON.stringify({ severity: { 'docs.version': 'high', 'docs.copyright': 'off' } });
  assert.equal(found('docs.version', { ...files, '.reporeliefrc.json': severity })[0].priority, 'high');
  assert.deepEqual(found('docs.copyright', { ...files, '.reporeliefrc.json': severity }), []);
});

test('the CLI uses the current year', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reporelief-'));
  try {
    const cli = fileURLToPath(new URL('../bin/reporelief.js', import.meta.url));
    const year = new Date().getFullYear();
    const ids = async text => {
      await writeFile(join(root, 'LICENSE'), text);
      const { stdout } = spawnSync(process.execPath, [cli, root, '--json'], { encoding: 'utf8' });
      return JSON.parse(stdout).findings.map(f => f.id).filter(id => id.startsWith('docs.copyright'));
    };
    assert.deepEqual(await ids('Copyright 2001-2002 Ada'), ['docs.copyright:LICENSE:1']);
    assert.deepEqual(await ids(`Copyright 2001-${year + 1} Ada`), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('long lines are read in linear time', () => {
  const started = performance.now();
  for (const text of ['npm ' + 'a'.repeat(400_000) + '@1.0.0', 'npm ' + 'a@1.0.0'.repeat(50_000), 'copyright ' + '2020-'.repeat(80_000), 'npm x@1.0.0-' + 'a.'.repeat(150_000)])
    report({ 'package.json': pkg('tool', '2.0.0'), 'README.md': text });
  assert.ok(performance.now() - started < 3_000);
});

test('placeholder text in README and docs is reported outside code blocks', () => {
  const files = {
    'README.md': [
      '# Tool',
      'Lorem ipsum dolor sit amet.',
      '```md',
      'TODO: example inside a fenced block',
      '```',
      'Use `TBD` in templates when unknown.',
      '<!-- Coming soon: hidden note -->',
      '## Roadmap',
      'Coming soon'
    ].join('\n'),
    'docs/guide.md': 'TODO: document flags\nStatus: TBD\n',
    'CHANGELOG.md': 'TBD entry in history\n',
    'src/app.js': '// TODO: not a doc file\n'
  };
  assert.deepEqual(evidence('docs.placeholder', files), [
    'README.md:2: Lorem ipsum',
    'README.md:9: Coming soon',
    'docs/guide.md:1: TODO:',
    'docs/guide.md:2: TBD'
  ]);
  for (const item of found('docs.placeholder', files)) {
    assert.equal(item.priority, 'low');
  }
});

test('multiline comments are not unfinished documentation', () => {
  assert.deepEqual(evidence('docs.placeholder', { 'README.md': '<!--\nTBD\n-->' }), []);
});
