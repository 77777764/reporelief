import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { rules } from '../src/config.js';

const cli = fileURLToPath(new URL('../bin/reporelief.js', import.meta.url));
const run = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

test('--list-checks prints a header and one row per check with severity and description', () => {
  const lines = run('--list-checks').trimEnd().split('\n');
  assert.match(lines[0], /^Rule\s+Severity\s+Description$/);
  assert.equal(lines.length, rules.length + 1);
  rules.forEach((rule, index) => {
    const row = lines[index + 1];
    assert.ok(row.startsWith(rule.id), row);
    assert.ok(row.includes(rule.severity), row);
    assert.ok(row.endsWith(rule.description), row);
  });
});

test('--list-checks --format json prints every check as JSON', () => {
  assert.deepEqual(JSON.parse(run('--list-checks', '--format', 'json')), rules);
  assert.deepEqual(JSON.parse(run('--list-checks', '--json')), rules);
  assert.equal(new Set(rules.map(rule => rule.id)).size, rules.length);
  for (const rule of rules) {
    assert.ok(['high', 'medium', 'low'].includes(rule.severity), rule.id);
    assert.ok(rule.description && !rule.description.includes('\n'), rule.id);
  }
});

test('--list-checks is an alias of --list-rules and exits 0 without scanning', () => {
  for (const args of [['--list-checks'], ['--list-checks', '--format', 'json']]) {
    const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 0, args.join(' '));
    assert.equal(result.stderr, '', args.join(' '));
    assert.equal(result.stdout, run(...args.map(arg => arg === '--list-checks' ? '--list-rules' : arg)));
  }
});

test('--list-checks rejects scan options, a directory and other formats', () => {
  for (const args of [
    ['--list-checks', '--format', 'markdown'],
    ['--list-checks', '--score'],
    ['--list-checks', '--config', 'x.json'],
    ['--list-checks', '.'],
    ['--list-checks', '--init'],
    ['--list-checks', '--watch']
  ]) {
    const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1, args.join(' '));
    assert.equal(result.stdout, '', args.join(' '));
    assert.match(result.stderr, /--list-checks/, args.join(' '));
  }
});
