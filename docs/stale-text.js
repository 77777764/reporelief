const copyrightLine = /\bcopyright\b|©/i;
const openRange = /\b(?:19|20)\d\d\s*[-–—]\s*(?:present|now|today|current)\b/i;
const years = /\b((?:19|20)\d\d)(?:\s*[-–—]\s*((?:19|20)\d\d))?\b/g;
const lines = text => text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);

/**
 * Find root license and README files whose latest copyright year closes a range
 * that ended before currentYear. A single year is the year of publication and
 * does not go stale, so it is never reported.
 */
export function staleCopyrights(entries, currentYear) {
  if (!Number.isInteger(currentYear)) return [];
  const stale = [];
  for (const [path, text] of entries) {
    if (!/^(?:licen[sc]e|copying|notice|readme)(?:\.[^/]+)?$/i.test(path)) continue;
    let latest;
    for (const [index, line] of lines(text).entries()) {
      if (!copyrightLine.test(line)) continue;
      if (openRange.test(line)) { latest = { end: Infinity }; break; }
      for (const [range, first, last] of line.matchAll(years)) {
        const end = Number(last ?? first);
        if (!latest || end > latest.end) latest = { path, line: index + 1, range, end, isRange: last !== undefined };
      }
    }
    if (latest?.isRange && latest.end < currentYear) stale.push({ path, line: latest.line, range: latest.range });
  }
  return stale;
}

const release = /^\d+\.\d+\.\d+$/;
const docsPage = /\.(?:md|markdown|mdx)$/i;
// These pages name old versions on purpose.
const historyPage = /(?:^|\/)(?:changelog|changes|history|news|releases?|release[-_ ]?notes|migrat\w*|upgrad\w*|versioned_docs|archive)(?:[^/]*\.[^/]+$|\/)/i;
const installLine = /(?:^|[^\w-])(?:npm|npx|pnpm|yarn|bun|bunx|deno)(?![\w-])|unpkg\.com|jsdelivr\.net|esm\.sh/;
const pinnedVersion = /@(\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?)/g;
const packageName = /(?:@[a-z0-9~-][\w.~-]*\/)?[a-z0-9~-][\w.~-]*$/;
const versionBadge = /img\.shields\.io\/badge\/(?:version|release|npm)-v?(\d+\.\d+\.\d+)-(?!-)/gi;

/**
 * Compare the versions of the scanned package.json files with exact versions in
 * install commands and CDN links of Markdown pages, and with static version
 * badges in the README next to the package.json.
 */
export function staleVersions(entries) {
  const byName = new Map();
  const byDirectory = new Map();
  for (const [path, text] of entries) {
    if (!/(?:^|\/)package\.json$/.test(path)) continue;
    let manifest;
    try { manifest = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { continue; }
    const { name, version } = manifest ?? {};
    // A pre-release or 0.0.0 placeholder is not what the docs should install.
    if (typeof name !== 'string' || typeof version !== 'string' || !release.test(version) || version === '0.0.0') continue;
    byName.set(name, byName.has(name) && byName.get(name) !== version ? undefined : version);
    byDirectory.set(path.slice(0, -'package.json'.length), version);
  }
  if (!byDirectory.size) return [];

  const stale = [];
  for (const [path, text] of entries) {
    if (!docsPage.test(path) || historyPage.test(path)) continue;
    const readme = /^(.*\/)?readme\.[^/]+$/i.exec(path);
    const own = readme && byDirectory.get(readme[1] ?? '');
    for (const [index, line] of lines(text).entries()) {
      const report = (found, version) => stale.push({ path, line: index + 1, found, version });
      if (installLine.test(line)) {
        for (const match of line.matchAll(pinnedVersion)) {
          // npm names have at most 214 characters.
          const [name] = packageName.exec(line.slice(Math.max(0, match.index - 214), match.index)) ?? [];
          const version = byName.get(name);
          if (version && version !== match[1]) report(`${name}@${match[1]}`, version);
        }
      }
      if (own) for (const [, found] of line.matchAll(versionBadge)) if (found !== own) report(found, own);
    }
  }
  return stale;
}

const placeholderTarget = /(?:^|\/)readme\.(?:md|markdown|mdx)$|^docs\/.+\.(?:md|markdown|mdx)$/i;
const placeholderPhrase = /\b(?:lorem\s+ipsum\b|TODO\s*:|TBD\b|coming\s+soon\b)/i;
const inlineCode = /`[^`]*`/g;
const inlineComment = /<!--.*?-->/g;
const fenceMarker = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Find unfinished placeholder phrases (lorem ipsum, TODO:, TBD, coming soon)
 * in README and docs Markdown files outside fenced code blocks and inline code.
 */
export function placeholderDocs(entries) {
  const hits = [];
  for (const [path, text] of entries) {
    if (!placeholderTarget.test(path) || historyPage.test(path)) continue;
    let fence;
    for (const [index, line] of lines(text).entries()) {
      const marker = fenceMarker.exec(line);
      if (marker) {
        if (!fence) fence = marker[1];
        else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && line.slice(marker[0].length).trim() === '') {
          fence = undefined;
        }
        continue;
      }
      if (fence) continue;
      const prose = line.replace(inlineComment, '').replace(inlineCode, '');
      const match = placeholderPhrase.exec(prose);
      if (match) hits.push({ path, line: index + 1, phrase: match[0] });
    }
  }
  return hits;
}
