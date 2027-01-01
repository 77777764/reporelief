import { fencedBlocks } from './markdown-fences.js';

const normalize = path => {
  const parts = [];
  for (const part of path.replaceAll('\\', '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
};

const labelKey = label => label.trim().replace(/\s+/g, ' ').toLowerCase();

export function markdownProse(text) {
  return visibleMarkdown(withoutComments(text.replace(/^\uFEFF/, '')));
}

function visibleMarkdown(text, { inlineCode = false } = {}) {
  const lines = text.split(/\r\n|\n|\r/);
  for (const { line, end } of fencedBlocks(text)) lines.fill('', line - 1, end);

  return inlineCode ? lines : lines.map(line => line.replace(/(`+).*?\1/g, code => ' '.repeat(code.length)));
}

// Blanks HTML comments, keeping every line and column. "<!--" is plain text in code, and in
// a sentence when the comment is not closed in the same paragraph. With blocks, only comments
// that start a line are blanked.
function withoutComments(text, { blocks = false } = {}) {
  if (!text.includes('<!--')) return text;
  const starts = [0, ...[...text.matchAll(/\r\n|\n|\r/g)].map(match => match.index + match[0].length)];
  const lastClose = text.lastIndexOf('-->');
  let fences = fencedBlocks(text);
  let index = 0;
  let next = 0;
  // Keep source offsets stable, and only copy each marked range once.
  const spans = [];
  let copied = 0;
  const materialize = () => spans.join('') + text.slice(copied);
  let fenceIndex = 0;
  let ordinaryLine = -1;

  for (let at = text.indexOf('<!--'); at >= 0; at = text.indexOf('<!--', next)) {
    while (starts[index + 1] <= at) index++;
    while (fenceIndex < fences.length && fences[fenceIndex].end <= index) fenceIndex++;
    const fence = fences[fenceIndex];
    if (fence && fence.line - 1 <= index) {
      if (fence.end >= starts.length) break;
      next = starts[fence.end];
      continue;
    }

    next = at + 4;
    let block = false;
    let standalone = false;
    if (ordinaryLine !== index) {
      // Earlier masked text on this line can affect indentation and inline code.
      if (copied > starts[index]) {
        text = materialize();
        copied = 0;
        spans.length = 0;
      }
      const line = text.slice(starts[index], starts[index + 1]);
      const before = text.slice(starts[index], at);
      if (line.includes('`') && line.replace(/(`+).*?\1/g, code => ' '.repeat(code.length))[before.length] !== '<') continue;
      block = /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*[ \t]*$/.test(before);
      standalone = /^ {0,3}$/.test(before);
      if (/[a-z]/i.test(before) && !line.includes('`')) ordinaryLine = index;
    }
    if (text[at - 1] === '\\') continue;
    const close = at + 2 <= lastClose ? text.indexOf('-->', at + 2) : -1;
    if (close < 0 && !standalone) continue;

    const end = close < 0 ? text.length : close + 3;
    const comment = text.slice(at, end);
    if (!block && (blocks || /\r?\n[ \t]*\r?\n|\r[ \t]*\r/.test(comment))) continue;

    spans.push(text.slice(copied, at), comment.replace(/[^\r\n]/g, ' '));
    copied = end;
    // A fence inside the comment does not open a code block.
    if (/`{3}|~{3}/.test(comment)) {
      text = materialize();
      spans.length = 0;
      copied = 0;
      fences = fencedBlocks(text);
      fenceIndex = 0;
    }
    next = end;
  }

  return materialize();
}

// GitHub's heading slug: lowercase, punctuation dropped, each space turned into a hyphen.
function slugify(heading) {
  const letters = text => text.replace(/[^\p{L}\p{M}\p{Nd}\p{Nl}\p{Pc}\uE000 -]/gu, '');
  return letters(heading
    // Code is literal: <file> is not a tag and __init__ is not emphasis.
    .replace(/(`+)(.+?)\1/g, (_, ticks, code) => letters(code).replaceAll('_', '\uE000'))
    .replace(/!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])/g, '')
    .replace(/\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1')
    .replace(/<!--.*?-->|<\/?[a-z][^<>]*>|&#?\w+;/gi, '')
    .replace(/(?<![\p{L}\p{N}_])(_{1,3})(?=\S)(.+?)(?<=\S)\1(?![\p{L}\p{N}_])/gu, '$2'))
    .replace(/\uFE0F/g, '')
    .replaceAll('\uE000', '_')
    .toLowerCase()
    .replaceAll(' ', '-');
}

// Heading slugs plus explicit HTML id/name values and {#custom-id} suffixes.
function markdownAnchors(text) {
  // GitHub keeps a comment's place in a heading: "## Usage <!-- x -->" is #usage-.
  const lines = visibleMarkdown(withoutComments(text.replace(/^\uFEFF/, ''), { blocks: true }), { inlineCode: true });
  const anchors = new Set();
  const repeats = new Map();

  for (const [index, line] of lines.entries()) {
    const container = line.replace(/^(?: {0,3}(?:>|[-*+]|\d+[.)])[ \t]+)*/, '');
    const atx = container.match(/^ {0,3}#{1,6}(?:[ \t]+(.*))?$/);
    const setext = /^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[index + 1] ?? '');
    // GitHub also gives <h1>-<h6> an anchor. They may span a few lines.
    const html = /<h[1-6]\b/i.test(line) &&
      lines.slice(index, index + 10).join(' ').slice(0, 2000).match(/<h([1-6])\b[^<>]*>(.*?)<\/h\1>/i);
    if (!atx && !html && !(setext && line.trim())) continue;

    // Trim before images are dropped: GitHub keeps the space next to one as a hyphen.
    const heading = (atx ? (atx[1] ?? '').trim().replace(/(?:^|[ \t])#+$/, '') : html ? html[2] : line)
      .slice(0, 1000).trim();
    const custom = heading.match(/\{#([^\s{}]+)\}$/);
    if (custom) anchors.add(custom[1].toLowerCase()).add(slugify(heading.slice(0, custom.index).trim()));

    const slug = slugify(heading);
    let anchor = slug;
    // Repeated headings get -1, -2, ... and skip a suffix another heading already uses.
    while (repeats.has(anchor)) {
      repeats.set(slug, repeats.get(slug) + 1);
      anchor = `${slug}-${repeats.get(slug)}`;
    }
    repeats.set(anchor, 0);
    anchors.add(anchor);
  }

  for (const [tag] of lines.join('\n').matchAll(/<[a-z][^<>]*>/gi)) {
    for (const [, id] of tag.matchAll(/\s(?:id|name)\s*=\s*["']?([^"'\s>]+)/gi)) anchors.add(id.toLowerCase());
  }

  return anchors;
}

// The lowercased fragment, or undefined when it cannot name a heading: empty, #top, a bare
// "##" used for tooltips, a text fragment, a client-side route (#/guide) or a GitHub line link (#L10-L20).
function headingAnchor(destination) {
  try {
    const anchor = decodeURIComponent(destination.slice(destination.indexOf('#') + 1 || destination.length))
      .replace(/\\([!-/:-@[-`{-~])/g, '$1').toLowerCase().replace(/^user-content-|\uFE0F/g, '');
    if (anchor && anchor !== 'top' && !/^(?:#|:~:|!?\/|l\d+(?:c\d+)?(?:-l\d+(?:c\d+)?)?$)/.test(anchor)) return anchor;
  } catch { /* malformed percent-encoding */ }
}

// HTML <img src="..."> badges and screenshots: the same local existence check as Markdown
// images, since Markdown syntax cannot express them. External URLs are skipped like links.
const htmlImagePattern = /<img(?=\s)(?:"[^"]*"|'[^']*'|[^<>"'])*?\ssrc\s*=\s*(?:"([^"\n]*)"|'([^'\n]*)'|([^\s"'<>`=]+))/dgi;

// With anchors, also returns links whose #fragment is missing from the supplied text of their target.
export function missingMarkdownLinks(entries, availablePaths, { positions = false, anchors = false, onLink } = {}) {
  const known = new Set(availablePaths.map(normalize));

  const exists = path =>
    known.has(path) || [...known].some(p => p.startsWith(`${path}/`));

  const missing = [];
  const texts = new Map(anchors ? entries.filter(([p]) => /\.(md|markdown)$/i.test(p)) : []);
  const anchorsByPath = new Map();

  const hasAnchor = (path, anchor) => {
    if (!anchorsByPath.has(path)) anchorsByPath.set(path, markdownAnchors(texts.get(path)));
    return anchorsByPath.get(path).has(anchor);
  };

  for (const [source, text] of entries.filter(([p]) =>
    /\.(md|markdown)$/i.test(p)
  )) {
    const lines = visibleMarkdown(withoutComments(text));
    if (positions) {
      for (const [index, line] of lines.entries()) {
        if (/^(?: {4}|\t)/.test(line)) lines[index] = '';
      }
    }
    const definitions = new Map();

    function locate(match, index) {
      const [start, end] = match.indices[2] ?? match.indices[3];
      return { destination: match[2] ?? match[3], at: { line: index + 1, start, end } };
    }

    for (const [index, line] of lines.entries()) {
      const match = line.match(
        /^ {0,3}\[([^\]]+)\]:\s*(?:<([^>]+)>|(\S+))/d
      );

      if (match && !definitions.has(labelKey(match[1]))) {
        definitions.set(labelKey(match[1]), locate(match, index));
      }
    }

    const check = ({ destination, at }, line) => {
      onLink?.({ source, destination });
      if (/^(?:[a-z][a-z\d+.-]*:|\/|\?)/i.test(destination)) return;

      const local = destination.split(/[?#]/)[0];

      if (!local && !anchors) return;

      let decoded;

      try {
        decoded = decodeURIComponent(local).replace(
          /\\([\\()[\] ])/g,
          '$1'
        );
      } catch {
        return;
      }

      const directory = source.split('/').slice(0, -1).join('/');
      const target = local ? normalize(`${directory}/${decoded}`) : source;

      if (local && !exists(target)) {
        const link = { source, line, destination, target };
        if (positions) link.at = at;
        missing.push(link);
      } else if (texts.has(target)) {
        const anchor = headingAnchor(destination);
        if (anchor && !hasAnchor(target, anchor)) missing.push({ source, line, destination, target, anchor });
      }
    };

    lines.forEach((line, index) => {
      // An image tag can sit next to a link definition, so it is read before the definition line
      // is skipped.
      for (const match of line.matchAll(htmlImagePattern)) {
        const [, quoted, single, bare] = match;
        const group = quoted !== undefined ? 1 : single !== undefined ? 2 : 3;
        const [start, end] = match.indices[group];
        check({ destination: quoted ?? single ?? bare, at: { line: index + 1, start, end } }, index + 1);
      }
      if (/^ {0,3}\[[^\]]+\]:/.test(line)) return;

      // Deliberately bounded Markdown subset: inline links/images (balanced one-level
      // parentheses), reference links/images, and shortcut references with definitions.
      const pattern = /!?\[([^\]]*)\](?:\(\s*(?:<([^>\n]+)>|((?:\\.|[^\s()\\]|\((?:\\.|[^()])*\))+))(?:\s+["'][^\n]*?["'])?\s*\)|\[([^\]]*)\])?/dg;

      for (const match of line.matchAll(pattern)) {
        if (match.index > 0 && line[match.index - 1] === '\\') continue;

        const link = match[2] !== undefined || match[3] !== undefined
          ? locate(match, index)
          : definitions.get(labelKey(match[4] || match[1]));
        if (link) check(link, index + 1);
      }
    });
  }

  return missing;
}

// The text may hold images, as in a linked badge.
const linkPattern = /(?<!\\)(!?)\[((?:!\[[^[\]]*\](?:\([^()]*\))?|\\.|[^[\]\\])*)\]\(\s*(?:<([^<>]*)>|((?:\\.|[^\s()<>\\]|\([^()]*\))*))(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)/g;
// Domains reserved for examples (RFC 2606).
const placeholderUrl = /^https?:\/\/(?:[\w-]+\.)*example\.(?:com|net|org)(?![\w.-])/i;

// The owner and name of a GitHub repository URL, including git+, ssh and github: forms.
export function githubSlug(url) {
  const match = /^(?:git\+)?(?:https?:\/\/(?:www\.)?github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:|github:)([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#]|$)/i.exec(url.trim());
  return match ? { owner: match[1], name: match[2] } : null;
}
const templateWord = /^(?:your[-_](?:user(?:name)?|owner|org(?:ani[sz]ation)?|repo(?:sitory)?|project|app)|x{3,})$/i;
const genericWord = /^(?:user(?:name)?|owner|org(?:ani[sz]ation)?|repo(?:sitory)?|project|(?:repo|project|app)[-_]?name)$/i;
// Template leftovers such as your-username/your-repo or username/repo. With ownerOnly, an
// owner like your-username is enough; in docs it may be a deliberate fork placeholder.
export function placeholderSlug({ owner, name }, { ownerOnly = false } = {}) {
  return templateWord.test(name) || /^(?:repo|project|app)[-_]?name$/i.test(name) ||
    (genericWord.test(owner) && genericWord.test(name)) ||
    (templateWord.test(owner) && (ownerOnly || genericWord.test(name)));
}
const placeholderGithub = url => {
  const slug = githubSlug(url);
  return Boolean(slug) && /^https?:/i.test(url.trim()) && placeholderSlug(slug);
};

// Links that were never filled in: no text, no URL or a placeholder URL.
export function emptyLinks(entries) {
  const found = [];

  for (const [path, text] of entries) {
    if (!/\.(?:md|markdown)$/i.test(path)) continue;
    const lines = visibleMarkdown(withoutComments(text), { inlineCode: true });

    for (const [index, line] of lines.entries()) {
      if (/^(?: {4}|\t)/.test(line)) continue;
      const report = (link, problem) => found.push({ path, line: index + 1, link, problem });
      const definition = line.match(/^ {0,3}\[[^\]]+\]:\s*<?([^\s>]+)/);
      if (definition) {
        if (placeholderUrl.test(definition[1]) || placeholderGithub(definition[1])) report(definition[0].trim(), 'has a placeholder URL');
        continue;
      }

      // Inline code counts as link text, but links inside it are only examples.
      const code = line.replace(/(`+).*?\1/g, code => 'x'.repeat(code.length));
      for (const match of code.matchAll(linkPattern)) {
        const [all, image, label, bracketed, plain] = match;
        const link = line.slice(match.index, match.index + all.length);
        const url = (bracketed ?? plain).trim();
        if (!url) report(link, 'has no URL');
        else if (!image && !label.trim()) report(link, 'has no link text');
        else if (placeholderUrl.test(url) || placeholderGithub(url)) report(link, 'has a placeholder URL');
      }
    }
  }

  return found;
}

const workflowUrl = /^https?:\/\/(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+\/(?:actions\/workflows|workflows)\//i;
const isWorkflowBadge = url => workflowUrl.test(url) && /\/badge\.svg(?:[?#]|$)/i.test(url);

// Find badges and the workflow destinations wrapped around them. A plain link
// to another project's CI can be intentional.
export function markdownWorkflowBadgeUrls(text) {
  const urls = [];
  for (const [index, line] of visibleMarkdown(withoutComments(text), { inlineCode: true }).entries()) {
    if (/^(?: {4}|\t)/.test(line)) continue;
    const add = url => urls.push({ line: index + 1, url });
    const definition = line.match(/^ {0,3}\[[^\]]+\]:\s*<?([^\s>]+)/);
    if (definition) {
      if (isWorkflowBadge(definition[1])) add(definition[1]);
      continue;
    }
    const code = line.replace(/(`+).*?\1/g, code => 'x'.repeat(code.length));
    for (const [, image, label, bracketed, plain] of code.matchAll(linkPattern)) {
      const url = (bracketed ?? plain).trim();
      if (isWorkflowBadge(url)) add(url);
      if (image || !label.includes('![')) continue;
      for (const [, nestedImage, , nestedBracketed, nestedPlain] of label.matchAll(linkPattern)) {
        const badge = (nestedBracketed ?? nestedPlain).trim();
        if (!nestedImage || !isWorkflowBadge(badge)) continue;
        add(badge);
        if (workflowUrl.test(url)) add(url);
      }
    }
  }
  return urls;
}

const markdownFile = /\.(?:md|markdown)$/i;
const docsFile = /(?:^|\/)docs?\//i;
const standalonePage = /(?:^|\/)(?:readme|index|summary|changelog|license|security|contributing|code_of_conduct)\.(?:md|markdown)$/i;

// Markdown files in docs/ that no other scanned Markdown page points to. links are
// the { source, destination } pairs reported by missingMarkdownLinks.
export function orphanedDocs(entries, links) {
  const pages = entries.filter(([path]) => markdownFile.test(path));
  const candidates = pages.map(([path]) => path)
    .filter(path => docsFile.test(path) && !standalonePage.test(path));
  if (!candidates.length) return [];

  const html = pages.flatMap(([source, text]) => visibleMarkdown(withoutComments(text)).flatMap(line =>
    [...line.matchAll(/<a\s[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi)].map(match => ({ source, destination: match[1] }))));
  const linkedBy = new Map();

  for (const { source, destination } of [...links, ...html]) {
    const pathPart = destination.split(/[?#]/)[0];
    if (!pathPart || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(pathPart)) continue;
    let path;
    try { path = decodeURIComponent(pathPart).replace(/\\([\\()[\] ])/g, '$1'); } catch { continue; }

    const target = path.startsWith('/')
      ? normalize(path)
      : normalize(`${source.split('/').slice(0, -1).join('/')}/${path}`);
    if (!linkedBy.has(target)) linkedBy.set(target, new Set());
    linkedBy.get(target).add(source);
  }

  // A link to a folder leads to the files GitHub lists there, and site generators
  // accept links without the .md extension.
  return candidates.filter(path => ![
    path, path.replace(markdownFile, ''), path.split('/').slice(0, -1).join('/')
  ].some(target => [...linkedBy.get(target) ?? []].some(source => source !== path)));
}

// Prefer a complete quoted argument so spaces and punctuation stay in the filename.
const projectPath = /(["'])((?:\.\/)?(?:src|scripts|bin|docs|test)\/.*?)\1|(?<![\w.~/\\:@$-])(?:\.\/)?(?:src|scripts|bin|docs|test)\/[^\s"'`,;()]*/g;

// Repository paths such as `node scripts/old.js` in inline code that match neither a scanned
// file nor a directory. Paths are read from the repository root, as a command would run.
// Fenced and indented code, globs, placeholders, absolute paths and URLs are skipped.
export function staleInlineCodePaths(entries, availablePaths) {
  const known = new Set(availablePaths.map(normalize));
  const dirs = new Set();
  for (const item of known) {
    const parts = item.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  const exists = path => known.has(path) || dirs.has(path);
  const found = [];

  for (const [source, text] of entries) {
    if (!markdownFile.test(source)) continue;
    const lines = visibleMarkdown(withoutComments(text.replace(/^\uFEFF/, '')), { inlineCode: true });

    for (const [index, line] of lines.entries()) {
      if (/^(?: {4}|\t)/.test(line)) continue;
      const reported = new Set();

      for (const [, , code] of line.matchAll(/(`+)(.+?)\1/g)) {
        for (const [match, , quoted] of code.matchAll(projectPath)) {
          // A :line suffix or sentence punctuation is not part of the name.
          const path = (quoted ?? match).replace(/^\.\//, '').replace(/#.*$/, '').replace(/(?::\d+(?::\d+)?)?[.:!?]*$/, '');
          if (/[*?[\]{}<>$|&=]|:\/\/|\.\.\./.test(path) || reported.has(path)) continue;
          reported.add(path);
          if (!exists(normalize(path))) found.push({ source, line: index + 1, path });
        }
      }
    }
  }

  return found;
}

const docFilePattern = /\.(?:md|markdown|mdx|txt|rst|adoc)$/i;
// Scripts, tests and configuration files that other contributors run on their own machine.
const codeFilePattern = /\.(?:[cm]?[jt]sx?|py|go|rs|java|cs|cpp|c|h|rb|php|swift|kt)$/i;
const configFilePattern = /\.(?:json|jsonc|ya?ml|toml|ini|cfg|conf|properties|xml|gradle|sh|bash|zsh|ps1|bat|cmd)$|(?:^|\/)(?:Dockerfile|Makefile|Procfile)$/i;
// JSON and other escaped strings double the Windows separator, so one or two are accepted.
const localPathPattern = /(?:^|[^A-Za-z0-9_./\\-])((?:\/Users\/[A-Za-z0-9._-]+(?:\/[^\s)"'`<>]+)*|\/home\/[A-Za-z0-9._-]+(?:\/[^\s)"'`<>]+)*|[A-Za-z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)[A-Za-z0-9._-]+(?:(?:\\{1,2}|\/)[^\s)"'`<>]+)*))/g;
const placeholderUser = /^(?:user|username|name|your[-_]?name|your[-_]?user|example|me|dev)$/i;
const personalPathPrefix = /^(?:\/Users\/|\/home\/|[A-Za-z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/))([^/\\]+)/i;

// Markdown lines lose fenced and indented code, so only prose reaches the pattern.
function localPathFindings(source, text) {
  const body = text.replace(/^\uFEFF/, '');
  const lines = /\.(?:md|markdown|mdx)$/i.test(source)
    ? visibleMarkdown(body, { inlineCode: true })
    : body.split(/\r\n|\n|\r/);
  const findings = [];

  for (const [index, line] of lines.entries()) {
    localPathPattern.lastIndex = 0;
    let match;
    while ((match = localPathPattern.exec(line)) !== null) {
      const snippet = match[1];
      const userMatch = snippet.match(personalPathPrefix);
      if (userMatch && placeholderUser.test(userMatch[1])) continue;
      findings.push({ source, line: index + 1, snippet });
    }
  }

  return findings;
}

// Personal absolute paths in documentation.
export function leakedLocalPaths(entries) {
  return entries
    .filter(([source]) => docFilePattern.test(source))
    .flatMap(([source, text]) => localPathFindings(source, text));
}

// The same paths in scripts, tests and configuration, where another machine cannot resolve them.
export function leakedCodePaths(entries) {
  return entries
    .filter(([source]) => !docFilePattern.test(source) &&
      (codeFilePattern.test(source) || configFilePattern.test(source)))
    .flatMap(([source, text]) => localPathFindings(source, text));
}
