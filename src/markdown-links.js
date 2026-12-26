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

function visibleMarkdown(text) {
  let fence;

  return text.split(/\r\n|\n|\r/).map(line => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);

    if (marker) {
      if (!fence) fence = marker[1];
      else if (
        marker[1][0] === fence[0] &&
        marker[1].length >= fence.length &&
        /^[ \t]*$/.test(line.slice(marker[0].length))
      ) fence = undefined;

      return '';
    }

    return fence ? '' : line.replace(/(`+).*?\1/g, code => ' '.repeat(code.length));
  });
}

export function missingMarkdownLinks(entries, availablePaths, { positions = false, onLink } = {}) {
  const known = new Set(availablePaths.map(normalize));

  const exists = path =>
    known.has(path) || [...known].some(p => p.startsWith(`${path}/`));

  const missing = [];

  for (const [source, text] of entries.filter(([p]) =>
    /\.(md|markdown)$/i.test(p)
  )) {
    const editable = positions
      ? text.replace(/<!--[\s\S]*?(?:-->|$)/g, comment => comment.replace(/[^\r\n]/g, ' '))
      : text;
    const lines = visibleMarkdown(editable);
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
      if (/^(?:[a-z][a-z\d+.-]*:|\/|#|\?)/i.test(destination)) return;

      const local = destination.split(/[?#]/)[0];

      if (!local) return;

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
      const target = normalize(`${directory}/${decoded}`);

      if (!exists(target)) {
        const link = { source, line, destination, target };
        if (positions) link.at = at;
        missing.push(link);
      }
    };

    lines.forEach((line, index) => {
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

  const html = pages.flatMap(([source, text]) => visibleMarkdown(text).flatMap(line =>
    [...line.matchAll(/<a\s[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi)].map(match => ({ source, destination: match[1] }))));
  const linkedBy = new Map();

  for (const { source, destination } of [...links, ...html]) {
    let path = destination.split(/[?#]/)[0];
    const hosted = path.match(/^https?:\/\/github\.com\/[^/]+\/[^/]+\/(?:blob|tree)\/[^/]+\/(.+)$/i);
    if (hosted) path = `/${hosted[1]}`;
    if (!path || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(path)) continue;
    try { path = decodeURIComponent(path).replace(/\\([\\()[\] ])/g, '$1'); } catch { continue; }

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
