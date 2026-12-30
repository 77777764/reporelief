import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { analyze as browserAnalyze } from '../docs/analyze.js';
import { githubSlug, placeholderSlug } from '../src/markdown-links.js';
import { localizeReport } from '../docs/i18n.js';

const ids = (files, prefix) => analyze(files).findings.filter(f => f.id.startsWith(prefix));
const pkg = fields => JSON.stringify({ name: 'demo', ...fields }, null, 2) + '\n';

test('GitHub slugs are read from URL, git+, ssh and github: forms', () => {
  for (const url of ['https://github.com/acme/tool', 'https://www.github.com/acme/tool/issues', 'git+https://github.com/acme/tool.git',
    'git@github.com:acme/tool.git', 'ssh://git@github.com/acme/tool', 'github:acme/tool', 'https://github.com/acme/tool#readme'])
    assert.deepEqual(githubSlug(url), { owner: 'acme', name: 'tool' }, url);
  for (const url of ['https://gitlab.com/acme/tool', 'https://github.com/acme', 'acme/tool', 'https://example.com/github.com/acme/tool'])
    assert.equal(githubSlug(url), null, url);
});

test('placeholder slugs need a template name, or a generic owner and name', () => {
  for (const slug of ['your-username/your-repo', 'username/repo', 'USERNAME/REPOSITORY', 'acme/your-project', 'acme/repo-name', 'your-org/repository', 'xxx/project-name'])
    assert.ok(placeholderSlug(githubSlug('github:' + slug)), slug);
  for (const slug of ['acme/tool', 'octocat/Hello-World', 'user-name/tool', 'your-username/reporelief', 'owner/tool', 'YOURLS/YOURLS', 'acme/yourkit'])
    assert.equal(placeholderSlug(githubSlug('github:' + slug)), false, slug);
  assert.ok(placeholderSlug(githubSlug('github:your-username/reporelief'), { ownerOnly: true }));
});

test('Markdown links to placeholder GitHub repositories are unfinished links', () => {
  const findings = ids({
    'README.md': [
      '[![CI](https://github.com/your-username/your-repo/actions/workflows/ci.yml/badge.svg)](https://github.com/your-username/your-repo/actions)',
      'Fork [your copy](https://github.com/your-username/reporelief) first.',
      '`[code](https://github.com/username/repo)` stays an example.',
      '[real](https://github.com/acme/tool)',
      '',
      '[ref]: https://github.com/USERNAME/REPOSITORY',
    ].join('\n'),
  }, 'docs.empty-link');
  assert.deepEqual(findings.map(f => f.evidence[0]), [
    'README.md:1: [![CI](https://github.com/your-username/your-repo/actions/workflows/ci.yml/badge.svg)](https://github.com/your-username/your-repo/actions) has a placeholder URL',
    'README.md:6: [ref]: https://github.com/USERNAME/REPOSITORY has a placeholder URL',
  ]);
});

test('package.json URLs that are placeholders or name another repository are flagged at the field', () => {
  const files = {
    'package.json': pkg({
      repository: { type: 'git', url: 'git+https://github.com/acme/tool.git' },
      bugs: { url: 'https://github.com/template-co/starter/issues' },
      homepage: 'https://github.com/acme/tool#readme',
    }),
    'packages/web/package.json': pkg({ repository: 'github:your-username/web' }),
  };
  const report = analyze(files, [], Object.keys(files), new Map(), undefined, { includeLocations: true });
  const found = report.findings.filter(f => f.id.startsWith('docs.repo-url'));
  assert.deepEqual(found.map(f => [f.id, f.priority, f.evidence, f.locations]), [
    ['docs.repo-url:package.json:bugs', 'medium',
      ['package.json: bugs template-co/starter', 'package.json: repository acme/tool'],
      [{ path: 'package.json', line: 7 }]],
    ['docs.repo-url:packages/web/package.json:repository', 'medium',
      ['packages/web/package.json: repository your-username/web'],
      [{ path: 'packages/web/package.json', line: 3 }]],
  ]);
  assert.deepEqual(browserAnalyze(files), analyze(files));
  const pt = localizeReport(analyze(files), 'pt-BR').findings.find(f => f.id === found[0].id);
  assert.notEqual(pt.title, found[0].title);
  assert.notEqual(pt.action, found[0].action);
});

test('npm shorthand and matching URLs are not flagged; only the root package is compared', () => {
  assert.deepEqual(ids({ 'package.json': pkg({ repository: 'acme/tool', bugs: 'https://github.com/ACME/Tool/issues', homepage: 'https://acme.dev' }) }, 'docs.repo-url'), []);
  assert.deepEqual(ids({ 'packages/a/package.json': pkg({ repository: 'github:acme/mono', bugs: 'https://github.com/acme/other/issues' }) }, 'docs.repo-url'), []);
  assert.deepEqual(ids({ 'package.json': pkg({ bugs: 'https://github.com/someone/else/issues' }) }, 'docs.repo-url'), []);
});

test('README workflow badges are compared with package.json; other GitHub links are not', () => {
  const files = {
    'package.json': pkg({ repository: 'https://github.com/acme/tool' }),
    'README.md': [
      '[![CI](https://github.com/old-owner/tool/actions/workflows/ci.yml/badge.svg)](https://github.com/old-owner/tool/actions/workflows/ci.yml)',
      '[![Docs](https://github.com/acme/tool/actions/workflows/docs.yml/badge.svg)](https://github.com/acme/tool/actions/workflows/docs.yml)',
      'Built on [another project](https://github.com/vendor/lib) and [its CI](https://github.com/vendor/lib/actions/workflows/ci.yml).',
      '```md',
      '[![CI](https://github.com/example/demo/actions/workflows/ci.yml/badge.svg)](x)',
      '```',
    ].join('\n'),
  };
  assert.deepEqual(ids(files, 'docs.repo-url').map(f => f.evidence), [[
    'README.md:1: old-owner/tool',
    'package.json: repository acme/tool',
  ]]);
  assert.deepEqual(ids({ ...files, 'package.json': pkg({}) }, 'docs.repo-url'), []);
  const twoOnOneLine = { ...files, 'README.md': '![A](https://github.com/x/y/actions/workflows/a.yml/badge.svg) ![B](https://github.com/x/y/actions/workflows/b.yml/badge.svg)' };
  assert.equal(ids(twoOnOneLine, 'docs.repo-url').length, 1);
});

test('a stale badge image is reported even when its surrounding link is correct', () => {
  const files = {
    'package.json': pkg({ repository: 'https://github.com/acme/tool' }),
    'CONTRIBUTING.md': '[![CI](https://github.com/old-owner/tool/actions/workflows/ci.yml/badge.svg?sample=metadata)](https://github.com/acme/tool/actions/workflows/ci.yml)',
  };
  assert.deepEqual(ids(files, 'docs.repo-url').map(f => f.evidence), [[
    'CONTRIBUTING.md:1: old-owner/tool',
    'package.json: repository acme/tool',
  ]]);
});

test('the rule honors severity overrides', () => {
  const files = { 'package.json': pkg({ repository: 'github:your-username/your-repo' }) };
  for (const [level, expected] of [['off', []], ['low', ['low']]]) {
    const config = JSON.stringify({ severity: { 'docs.repo-url': level } });
    assert.deepEqual(ids({ ...files, '.reporeliefrc.json': config }, 'docs.repo-url').map(f => f.priority), expected);
  }
});
