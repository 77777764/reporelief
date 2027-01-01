import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';

test('detects leaked personal absolute local paths in docs outside fenced code blocks', () => {
  const report = analyze({
    'README.md': [
      '# Project',
      '## Setup',
      'Run from /Users/alice/projects/demo/run.sh',
      '```bash',
      'cd /Users/bob/secret-ignored-fence',
      '```',
      'Placeholder example: /Users/username/project and /home/user/app'
    ].join('\n'),
    'docs/windows.txt': 'Config at C:\\Users\\charlie\\AppData\\config.json',
    'src/index.js': 'const p = "/Users/dev-in-code/file.js";'
  }, [], ['README.md', 'docs/windows.txt', 'src/index.js'], new Map(), undefined, { includeLocations: true });

  const leaks = report.findings.filter(f => f.id.startsWith('docs.local-paths:'));
  assert.equal(leaks.length, 2);
  assert.deepEqual(leaks[0].evidence, ['README.md:3: /Users/alice/projects/demo/run.sh']);
  assert.deepEqual(leaks[0].locations, [{ path: 'README.md', line: 3 }]);
  assert.deepEqual(leaks[1].evidence, ['docs/windows.txt:1: C:\\Users\\charlie\\AppData\\config.json']);
});

test('detects hardcoded personal absolute paths in code and config files', () => {
  const report = analyze({
    'src/cache.js': [
      'export const cache = "/Users/dev-in-code/.cache/app";',
      'const notes = "/home/ana/notes";'
    ].join('\n'),
    'config/settings.json': '{ "data": "C:\\\\Users\\\\charlie\\\\AppData\\\\config.json" }',
    'scripts/run.sh': 'cd /home/ana/projects/demo',
    'README.md': 'Run from /Users/alice/projects/demo/run.sh'
  }, [], ['src/cache.js', 'config/settings.json', 'scripts/run.sh', 'README.md'], new Map(), undefined, { includeLocations: true });

  const leaks = report.findings.filter(f => f.id.startsWith('files.local-paths:'));
  assert.equal(leaks.length, 4);
  assert.deepEqual(leaks.map(finding => finding.evidence[0]), [
    'src/cache.js:1: /Users/dev-in-code/.cache/app',
    'src/cache.js:2: /home/ana/notes',
    'config/settings.json:1: C:\\\\Users\\\\charlie\\\\AppData\\\\config.json',
    'scripts/run.sh:1: /home/ana/projects/demo'
  ]);
  assert.deepEqual(leaks[0].locations, [{ path: 'src/cache.js', line: 1 }]);
  assert.equal(report.findings.filter(f => f.id.startsWith('docs.local-paths:')).length, 1);
});

test('leaves documented placeholders, relative paths and URLs out of code and config files', () => {
  const report = analyze({
    'src/placeholders.js': [
      'const a = "/Users/username/project";',
      'const b = "/home/user/app";',
      'const c = "C:\\\\Users\\\\example\\\\AppData";',
      'const d = "src/config/local.json";',
      'const e = "https://example.com/Users/alice/profile";'
    ].join('\n'),
    'config/app.json': '{ "root": "/Users/your-name/workspace/app" }',
    'package.json': '{}'
  }, [], ['src/placeholders.js', 'config/app.json', 'package.json']);

  assert.deepEqual(
    report.findings.filter(finding => finding.id.startsWith('files.local-paths:')),
    []
  );
});
