// Fixes that --fix-safe may apply. Each one only appends what a finding names:
// nothing is created, deleted or rewritten in place.
import { unifiedDiff } from './fix-links.js';

const CONTEXT = 3;
const lineEnding = text => (text.includes('\r\n') ? '\r\n' : '\n');
const lines = text => (text ? text.split(/(?<=\n)/) : []);

// Unified diff for an append. A last line without a newline is replaced by itself with one.
export function appendDiff({ path, before, after }) {
  const old = lines(before);
  const open = old.length > 0 && !old.at(-1).endsWith('\n');
  const kept = open ? old.length - 1 : old.length;
  const start = Math.max(0, kept - CONTEXT);
  const removed = old.slice(kept);
  const added = lines((open ? old.at(-1) : '') + after.slice(before.length));
  const oldCount = kept - start + removed.length;
  const newCount = kept - start + added.length;
  const range = count => (count ? `${start + 1},${count}` : `${start},0`);
  const text = line => line.replace(/\n$/, '') + '\n' + (line.endsWith('\n') ? '' : '\\ No newline at end of file\n');
  // The header, with the same path quoting as the link fixes.
  let diff = unifiedDiff({ path, before: '', after: '' });
  diff += `@@ -${range(oldCount)} +${range(newCount)} @@\n`;
  for (const line of old.slice(start, kept)) diff += ' ' + text(line);
  for (const line of removed) diff += '-' + text(line);
  for (const line of added) diff += '+' + text(line);
  return diff;
}

export function safeFixes(findings, files) {
  const fixes = [];
  const gitignore = findings.find(finding => finding.id === 'files.gitignore');
  if (gitignore && typeof files['.gitignore'] === 'string') {
    const before = files['.gitignore'];
    const eol = lineEnding(before);
    const lead = before && !before.endsWith('\n') ? eol : '';
    fixes.push({
      path: '.gitignore',
      before,
      after: before + lead + gitignore.evidence.map(pattern => pattern + eol).join(''),
      patterns: gitignore.evidence.length,
      newline: Boolean(lead)
    });
  }
  const newline = findings.find(finding => finding.id === 'files.final-newline');
  for (const { path } of newline?.locations ?? []) {
    const before = files[path];
    // The .gitignore fix above already ends that file with a newline.
    if (typeof before !== 'string' || fixes.some(fix => fix.path === path)) continue;
    fixes.push({ path, before, after: before + lineEnding(before), patterns: 0, newline: true });
  }
  return fixes;
}
