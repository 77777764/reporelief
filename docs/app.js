import { configName, ignoreFileName, maxConfigBytes, parseConfig, parseIgnoreFile } from './config.js';
import { analyze } from './analyze.js';
import { t, localizeReport, exportMarkdown } from './i18n.js?v=20261230-presets';
import { createDemo, applyDemoFix, demoPresets } from './sample.js?v=20261230-presets';
const $ = id => document.getElementById(id);
let locale;
try { locale = localStorage.getItem('reporelief-language'); } catch { /* Storage can be blocked; keep the default. */ }
if (!['en', 'pt-BR'].includes(locale)) locale = navigator.language.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en';
let demoState = createDemo();
let mode = 'sample';
const auditOptions = () => ({ currentYear: new Date().getFullYear(), sizes: localSizes });
let report = analyze(demoState.files);
let initialCount = report.summary.findings;
let sourcePath = 'README.md';
let localFiles;
let localPaths;
let localConfig;
let localSizes;
let busy = false;
let copying = false;
let requestId = 0;
let notice;
const text = (key, vars) => t(locale, key, vars);
function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}
function translatePage() {
  document.documentElement.lang = locale;
  document.title = text('title');
  document.querySelector('meta[name="description"]').content = text('description');
  document.querySelectorAll('[data-i18n]').forEach(node => { node.textContent = text(node.dataset.i18n); });
  document.querySelectorAll('[data-i18n-aria-label]').forEach(node => { node.setAttribute('aria-label', text(node.dataset.i18nAriaLabel)); });
  $('language').value = locale;
}
function renderDemo() {
  $('demo-panel').hidden = mode !== 'sample';
  if (mode !== 'sample') return;
  const { fixes } = demoPresets[demoState.preset];
  for (const preset of Object.keys(demoPresets)) $(`preset-${preset}`).setAttribute('aria-pressed', String(preset === demoState.preset));
  const paths = Object.keys(demoState.files).sort();
  if (!paths.includes(sourcePath)) sourcePath = paths[0];
  $('sample-file').replaceChildren(...paths.map(path => new Option(path, path)));
  $('sample-file').value = sourcePath;
  $('sample-source').textContent = demoState.files[sourcePath].split('\n').map((line, index) => `${String(index + 1).padStart(2)}  ${line}`).join('\n');
  $('demo-fixes').replaceChildren(...fixes.map(fix => {
    const card = element('div', undefined, 'demo-fix');
    card.append(element('h4', text(`fix.${fix.id}.title`)), element('p', text(`fix.${fix.id}.detail`)));
    const applied = demoState.applied.includes(fix.id);
    const button = element('button', text(applied ? 'applied' : 'apply'), 'quiet');
    button.dataset.fix = fix.id;
    button.disabled = applied;
    card.append(button);
    return card;
  }));
  $('demo-progress').textContent = text('progress', { done: demoState.applied.length, steps: fixes.length, before: initialCount, after: report.summary.findings });
  if (!report.findings.length) $('demo-progress').append(element('p', text('completed')));
}
function render() {
  $('mode').textContent = text(mode === 'sample' ? 'sampleMode' : 'localMode');
  $('metrics').replaceChildren(...Object.entries(report.summary).map(([label, value]) => {
    const el = element('div', undefined, 'metric');
    el.append(element('strong', value), element('span', text(label)));
    return el;
  }));
  const translated = localizeReport(report, locale);
  const filtered = translated.findings.filter(f => $('priority').value === 'all' || f.priority === $('priority').value);
  $('findings').replaceChildren(...filtered.map(f => {
    const el = element('article', undefined, 'finding');
    const body = element('div');
    body.append(element('h3', f.title), element('code', f.evidence.join('\n')), element('p', f.action));
    if (mode === 'sample') {
      const inspect = element('button', text('inspect'), 'quiet inspect');
      inspect.dataset.inspect = f.id;
      body.append(inspect);
    }
    el.append(element('span', text(f.priority), `badge ${f.priority}`), body);
    return el;
  }));
  if (!filtered.length) $('findings').append(element('p', text(report.findings.length ? 'noFiltered' : 'noFindings'), 'empty'));
  const status = text('status', { count: filtered.length, total: report.findings.length });
  $('status').textContent = busy ? text('reading') : notice ? `${text(notice.key, notice.vars)} ${status}` : status;
  $('rerun').disabled = busy;
  $('export').disabled = busy;
  $('copy-markdown').disabled = busy || copying;
  $('download-json').disabled = busy;
  $('workbench').setAttribute('aria-busy', String(busy));
  renderDemo();
}
function runDemo(scroll = true, preset = demoState.preset) {
  requestId++;
  busy = false;
  demoState = createDemo(preset);
  mode = 'sample';
  localFiles = undefined;
  localPaths = undefined;
  localConfig = undefined;
  $('folder').value = '';
  $('priority').value = 'all';
  sourcePath = 'README.md';
  report = analyze(demoState.files);
  initialCount = report.summary.findings;
  notice = undefined;
  render();
  if (scroll) {
    $('demo-title').tabIndex = -1;
    $('demo-title').focus({ preventScroll: true });
    $('workbench').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
$('demo').addEventListener('click', () => runDemo());
$('reset-demo').addEventListener('click', () => runDemo(false));
for (const preset of Object.keys(demoPresets)) $(`preset-${preset}`).addEventListener('click', () => runDemo(false, preset));
$('open-folder-demo').addEventListener('click', () => $('folder').click());
$('language').addEventListener('change', event => {
  locale = event.target.value;
  try { localStorage.setItem('reporelief-language', locale); } catch { /* Storage can be blocked; the choice lasts this visit. */ }
  translatePage();
  render();
});
$('priority').addEventListener('change', () => { notice = undefined; render(); });
$('sample-file').addEventListener('change', event => { sourcePath = event.target.value; renderDemo(); });
$('demo-fixes').addEventListener('click', event => {
  const button = event.target.closest('[data-fix]');
  if (!button || mode !== 'sample') return;
  const before = report.summary.findings;
  const next = applyDemoFix(demoState, button.dataset.fix);
  if (next === demoState) return;
  demoState = next;
  sourcePath = demoPresets[demoState.preset].fixes.find(fix => fix.id === button.dataset.fix).file;
  report = analyze(demoState.files);
  notice = { key: 'changeApplied', vars: { before, after: report.summary.findings } };
  render();
  // Rendering replaces the clicked button; keep keyboard focus on its new instance.
  $('sample-file').focus({ preventScroll: true });
});
$('findings').addEventListener('click', event => {
  const button = event.target.closest('[data-inspect]');
  if (!button || mode !== 'sample') return;
  const finding = report.findings.find(f => f.id === button.dataset.inspect);
  sourcePath = Object.keys(demoState.files).find(path => finding.evidence.some(e => e === path || e.startsWith(`${path}:`))) ?? 'README.md';
  renderDemo();
  $('sample-file').focus({ preventScroll: true });
  $('sample-source').scrollIntoView({ behavior: 'smooth', block: 'center' });
});
$('rerun').addEventListener('click', () => {
  report = mode === 'sample' ? analyze(demoState.files) : analyze(localFiles, [], localPaths, undefined, localConfig, auditOptions());
  notice = { key: 'auditAgain', vars: { count: report.summary.findings } };
  render();
});
$('folder').addEventListener('change', async event => {
  const selected = [...event.target.files];
  if (!selected.length) return;
  const currentRequest = ++requestId;
  busy = true;
  notice = undefined;
  render();
  try {
    const files = {};
    const availablePaths = [];
    const sizes = new Map();
    let total = 0;
    const relativePath = file => file.webkitRelativePath.split('/').slice(1).join('/');
    const configFile = selected.find(file => relativePath(file) === configName);
    const ignoreFile = selected.find(file => relativePath(file) === ignoreFileName);
    let config;
    try {
      if (configFile?.size > maxConfigBytes || ignoreFile?.size > maxConfigBytes) throw new Error();
      // Read only when selected, so a folder without one waits on nothing more.
      config = parseConfig(await configFile?.text(), parseIgnoreFile(ignoreFile ? await ignoreFile.text() : ''));
    } catch { throw new Error('badConfig'); }
    const retained = [];
    for (const file of selected) {
      const path = relativePath(file);
      if (config.ignored(path)) continue;
      if (retained.length >= 10000) throw new Error('tooMany');
      retained.push([file, path]);
    }
    for (const [file, path] of retained) {
      if (currentRequest !== requestId) return;
      if (/(?:^|\/)(?:node_modules|\.git|dist|vendor|build|coverage|\.venv)(?:\/|$)|(?:^|\/)\.env(?:\.(?!example$)|$)/.test(path)) continue;
      availablePaths.push(path);
      sizes.set(path, file.size);
      if (file.size > 512000) continue;
      total += file.size;
      if (total > 20000000) throw new Error('tooLarge');
      const contents = await file.text();
      if (!contents.includes('\0')) files[path] = contents;
    }
    if (currentRequest !== requestId) return;
    if (!Object.keys(files).length) throw new Error('noText');
    localFiles = files;
    localPaths = availablePaths;
    localConfig = config;
    localSizes = sizes;
    report = analyze(files, [], availablePaths, undefined, config, auditOptions());
    mode = 'local';
    $('priority').value = 'all';
    notice = undefined;
  } catch (error) {
    if (currentRequest !== requestId) return;
    notice = { key: ['tooMany', 'tooLarge', 'noText', 'badConfig'].includes(error.message) ? error.message : 'readError' };
  } finally {
    if (currentRequest === requestId) { busy = false; render(); }
  }
});
function downloadReport(content, type, name) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  try {
    const link = element('a');
    link.href = url;
    link.download = name;
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
$('export').addEventListener('click', () => {
  downloadReport(exportMarkdown(report, locale), 'text/markdown;charset=utf-8', text('downloadName'));
});
$('copy-markdown').addEventListener('click', async () => {
  if (busy || copying) return;
  copying = true;
  $('copy-markdown').disabled = true;
  const snapshot = report;
  const currentRequest = requestId;
  let key;
  try {
    await navigator.clipboard.writeText(exportMarkdown(snapshot, locale));
    key = 'markdownCopied';
  } catch {
    key = 'copyFailed';
  } finally {
    copying = false;
    // A new audit may have replaced the report while permission was pending.
    if (!busy && requestId === currentRequest && report === snapshot) notice = { key };
    render();
  }
});
$('download-json').addEventListener('click', () => {
  if (busy) return;
  try {
    downloadReport(JSON.stringify(report, null, 2) + '\n', 'application/json;charset=utf-8', text('jsonName'));
    notice = { key: 'jsonDownloadStarted' };
  } catch {
    notice = { key: 'jsonDownloadFailed' };
  }
  render();
});
translatePage();
runDemo(false);
