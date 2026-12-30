import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { analyze } from '../src/analyze.js';
import { createDemo, applyDemoFix, demoPresets } from '../docs/sample.js';
import { exportMarkdown } from '../docs/i18n.js';

test('workbench exports the whole current report locally and reports clipboard failures', async t => {
  const html = await readFile(new URL('../docs/index.html', import.meta.url), 'utf8');
  const downloads = [];
  const copied = [];
  const blobs = new Map();
  const revoked = [];
  let failDownload = false;
  class Node {
    children = [];
    listeners = {};
    dataset = {};
    value = '';
    disabled = false;
    textContent = '';
    addEventListener(name, listener) { this.listeners[name] = listener; }
    replaceChildren(...children) { this.children = children; }
    append(...children) { this.children.push(...children); }
    setAttribute() {}
    focus() {}
    scrollIntoView() {}
    click() {
      if (this.tag === 'a') {
        if (failDownload) throw new Error('download failed');
        downloads.push({ name: this.download, blob: blobs.get(this.href) });
      }
      return this.listeners.click?.({ target: this });
    }
    constructor(tag) { this.tag = tag; }
  }
  const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, new Node()]));
  const $ = id => elements.get(id);
  const defineGlobal = (key, value) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  };
  const clipboard = { writeText: async value => { copied.push(value); } };
  defineGlobal('document', {
    getElementById: $,
    createElement: tag => new Node(tag),
    documentElement: {},
    querySelector: () => ({}),
    querySelectorAll: () => []
  });
  defineGlobal('navigator', { language: 'en', clipboard });
  defineGlobal('localStorage', { getItem: () => 'en', setItem: () => {} });
  defineGlobal('Option', class {});
  t.mock.method(URL, 'createObjectURL', blob => {
    const url = 'blob:fixture/' + blobs.size;
    blobs.set(url, blob);
    return url;
  });
  t.mock.method(URL, 'revokeObjectURL', url => { revoked.push(url); });
  t.mock.method(globalThis, 'setTimeout', callback => { callback(); });
  t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected network request'); });

  await import('../docs/app.js');
  const initial = analyze(createDemo().files);
  $('priority').value = 'high';
  $('priority').listeners.change();
  await $('copy-markdown').click();
  assert.equal(copied[0], exportMarkdown(initial, 'en'));
  assert.match($('status').textContent, /copied/i);
  $('download-json').click();
  assert.equal(downloads[0].name, 'reporelief-plan.json');
  assert.equal(downloads[0].blob.type, 'application/json;charset=utf-8');
  assert.deepEqual(JSON.parse(await downloads[0].blob.text()), initial);
  assert.match($('status').textContent, /download/i);
  $('export').click();
  assert.equal(downloads[1].name, 'reporelief-plan.md');
  assert.equal(await downloads[1].blob.text(), exportMarkdown(initial, 'en'));
  assert.equal(revoked.length, 2);
  failDownload = true;
  $('download-json').click();
  assert.match($('status').textContent, /could not start/i);
  assert.equal(downloads.length, 2);
  assert.equal(revoked.length, 3, 'the URL is released even if download initiation fails');
  failDownload = false;

  $('demo-fixes').listeners.click({ target: { closest: () => ({dataset: { fix: 'docs' }}) } });
  const updated = analyze(applyDemoFix(createDemo(), 'docs').files);
  $('language').listeners.change({ target: { value: 'pt-BR' } });
  await $('copy-markdown').click();
  assert.equal(copied[1], exportMarkdown(updated, 'pt-BR'));
  assert.match($('status').textContent, /copiado/);
  $('download-json').click();
  assert.deepEqual(JSON.parse(await downloads[2].blob.text()), updated, 'JSON must retain stable engine values across locale changes');

  for (const preset of ['python', 'docs', 'node']) {
    const sample = createDemo(preset);
    const { id } = demoPresets[preset].fixes[0];
    $(`preset-${preset}`).click();
    await $('copy-markdown').click();
    assert.equal(copied.at(-1), exportMarkdown(analyze(sample.files), 'pt-BR'), preset);
    $('demo-fixes').listeners.click({ target: { closest: () => ({ dataset: { fix: id } }) } });
    await $('copy-markdown').click();
    assert.equal(copied.at(-1), exportMarkdown(analyze(applyDemoFix(sample, id).files), 'pt-BR'), preset);
    $('reset-demo').click();
    await $('copy-markdown').click();
    assert.equal(copied.at(-1), exportMarkdown(analyze(sample.files), 'pt-BR'), `restart keeps the ${preset} preset`);
  }

  clipboard.writeText = async () => { throw new Error('permission denied'); };
  await $('copy-markdown').click();
  assert.match($('status').textContent, /não foi possível/i);
  assert.doesNotMatch($('status').textContent, /copiado/);
  delete navigator.clipboard;
  await $('copy-markdown').click();
  assert.match($('status').textContent, /não foi possível/i);

  let resolveCopy;
  navigator.clipboard = { writeText: () => new Promise(resolve => { resolveCopy = resolve; }) };
  const pending = $('copy-markdown').click();
  assert.ok($('copy-markdown').disabled);
  $('reset-demo').click();
  resolveCopy();
  await pending;
  assert.doesNotMatch($('status').textContent, /copiado/);
  assert.equal($('copy-markdown').disabled, false);

  let resolveText;
  const file = { webkitRelativePath: 'folder/README.md', size: 32, text: () => new Promise(resolve => { resolveText = resolve; }) };
  const loading = $('folder').listeners.change({ target: { files: [file] } });
  // Reading the optional configuration yields once before reading selected files.
  await Promise.resolve();
  assert.ok($('copy-markdown').disabled);
  assert.ok($('download-json').disabled);
  assert.ok($('export').disabled);
  resolveText('# Local repository\n\n## Usage\nRun it.\n');
  await loading;
  assert.equal($('copy-markdown').disabled, false);
  assert.equal($('download-json').disabled, false);
  $('download-json').click();
  assert.deepEqual(JSON.parse(await downloads.at(-1).blob.text()), analyze({ 'README.md': '# Local repository\n\n## Usage\nRun it.\n' }, [], ['README.md']));
});
