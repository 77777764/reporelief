import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { localizeReport } from '../docs/i18n.js';

const anchorFindings = files => analyze(files).findings.filter(f => f.id.startsWith('docs.anchor:'));
const evidence = files => anchorFindings(files).map(f => f.evidence[0]);
const page = (...lines) => ({ 'README.md': lines.join('\n') });

test('valid heading slugs in the same file and in other files are accepted', () => {
  assert.deepEqual(evidence({
    'README.md': [
      '# My Project!', 'Setup & Usage', '---', '## `--fail-on` flag', '## The [guide](docs/guide.md) for snake_case',
      '## _Really_ **bold** title ##', '## Ação rápida', '> ## Quoted', '<a name="legacy"></a><p id=\'intro\'>', '## Named {#custom}',
      '## `get <file> [path]` and `__init__`', '## ⚙️ Settings',
      '[a](#my-project) [b](#setup--usage) [c](#--fail-on-flag) [d](#the-guide-for-snake_case) [e](#really-bold-title)',
      '[f](#a%C3%A7%C3%A3o-r%C3%A1pida) [g](#quoted) [h](#legacy) [i](#intro) [j](#custom) [k](#My-Project "title") [l](#user-content-quoted)',
      '[q](#get-file-path-and-__init__) [r](#-settings) [s](#%EF%B8%8F-settings)',
      '[m](docs/guide.md#install) [n](./docs/guide.md?plain=1#install) [o][ref] [p](README.md#quoted)', '[ref]: docs/guide.md#install'
    ].join('\n'),
    'docs/guide.md': '# Guide\r\n## Install\r\n[back](../README.md#my-project)'
  }), []);
});

test('HTML headings, images, one-line code and a byte order mark match what GitHub renders', () => {
  assert.deepEqual(evidence(page(
    '\uFEFF# Title', '<h2 align="center">Install</h2>', '<h3>', '  Run it', '</h3>', '## Install', '## <img src="x"> Windows',
    '### Tools [![][AL]](https://example.com)', "```run 'x'```", '## After', '## snake_case', '## Contents <!-- omit in toc -->',
    '[a](#title) [b](#install) [c](#run-it) [d](#install-1) [e](#-windows) [f](#tools-) [g](#after) [h](#snake\\_case) [i](## "tip")',
    '[j](#windows) [k](#contents-)'
  )), ['README.md:14: #windows -> README.md#windows']);
});

test('renamed headings are reported with the source line and target anchor', () => {
  assert.deepEqual(evidence({
    'README.md': '# Project\n## Getting started\n[toc](#quick-start)\n[guide](docs/guide.md#setup) and [ref][r]\n\n[r]: docs/guide.md#gone',
    'docs/guide.md': '# Guide\n## Installation\n'
  }), [
    'README.md:3: #quick-start -> README.md#quick-start',
    'README.md:4: docs/guide.md#setup -> docs/guide.md#setup',
    'README.md:4: docs/guide.md#gone -> docs/guide.md#gone'
  ]);
});

test('duplicate headings are numbered like GitHub', () => {
  const links = '[a](#usage) [b](#usage-1) [c](#usage-2) [d](#usage-1-1) [e](#usage-3)';
  assert.deepEqual(evidence(page('## Usage', '## Usage', '## Usage', links)), [
    'README.md:4: #usage-1-1 -> README.md#usage-1-1',
    'README.md:4: #usage-3 -> README.md#usage-3'
  ]);
  assert.deepEqual(evidence(page('## Usage', '## Usage-1', '## Usage', '[a](#usage) [b](#usage-1) [c](#usage-2)')), []);
});

test('headings inside fenced code are not anchors', () => {
  assert.deepEqual(evidence(page('```sh', '# install', '```', '[a](#install)')), ['README.md:4: #install -> README.md#install']);
});

test('external links, code, line links and unread targets are left alone', () => {
  assert.deepEqual(evidence({
    'README.md': '[a](https://example.com/#nope) [b](/docs#nope) `[c](#nope)` [d](#) [e](#top) [f](src/a.js#L3) [g](docs/a.md?plain=1#L10-L20)\n' +
      '[h](missing.md#nope) [i](docs#nope) [j](#%E0%A4%A) [k](#:~:text=nope) [l](#/route)\n```md\n[l](#nope)\n```',
    'docs/a.md': '# A', 'src/a.js': ''
  }), []);
});

test('docs.anchor has its own severity, honours ignore and is translated', () => {
  const files = { ...page('# Project', '[a](#gone)'), 'docs/old.md': '[b](#gone)' };
  const config = value => ({ ...files, '.reporeliefrc.json': JSON.stringify(value) });
  assert.deepEqual(anchorFindings(files).map(f => f.priority), ['medium', 'medium']);
  assert.deepEqual(anchorFindings(config({ ignore: ['docs'], severity: { 'docs.anchor': 'low' } })).map(f => f.priority), ['low']);
  assert.deepEqual(evidence(config({ severity: { 'docs.anchor': 'off' } })), []);
  const [finding] = anchorFindings(files);
  const translated = localizeReport(analyze(files), 'pt-BR').findings.find(f => f.id === finding.id);
  assert.notEqual(translated.title, finding.title);
  assert.notEqual(translated.action, finding.action);
});
