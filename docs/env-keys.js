// Find environment variables that code reads but .env.example does not list.

const keyPattern = String.raw`([A-Za-z_]\w*)`;
const scriptReads = [
  new RegExp(String.raw`\b(?:process|import\.meta)\.env(?:\?)?\.${keyPattern}`, 'g'),
  new RegExp(String.raw`\b(?:process|import\.meta)\.env(?:\?\.)?\[\s*(["'\`])${keyPattern}\1\s*\]`, 'g')
];
const destructured = /\{([^{}]*)\}\s*=\s*(?:process|import\.meta)\.env\b(?!\s*[.[?])/g;
const pythonReads = [
  new RegExp(String.raw`\bgetenv\(\s*(["'])${keyPattern}\1`, 'g'),
  new RegExp(String.raw`\benviron(?:\.get\(|\[)\s*(["'])${keyPattern}\1`, 'g')
];

// Set by the system, a shell, a CI service, or the runtime and its tools.
const provided = new Set(['CI', 'HOME', 'PATH', 'PWD', 'SHELL', 'TERM', 'TMPDIR', 'TMP', 'TEMP', 'USER', 'USERNAME', 'USERPROFILE',
  'LANG', 'TZ', 'EDITOR', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMDATA', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'HOSTNAME',
  'DISPLAY', 'WAYLAND_DISPLAY', 'COLORTERM', 'NO_COLOR', 'FORCE_COLOR', 'VIRTUAL_ENV', 'NODE_ENV', 'NODE_OPTIONS', 'NODE_PATH', 'NODE_DEBUG',
  'DEV', 'PROD', 'SSR', 'MODE', 'BASE_URL', 'VITEST', 'JEST_WORKER_ID', 'NEXT_RUNTIME', 'NEXT_PHASE', 'VERCEL', 'NETLIFY']);
const providedPrefix = /^(?:npm_|GITHUB_|RUNNER_|XDG_|LC_|PYTHON|VERCEL_)/;

// Blank comments, but keep offsets. A // inside a string, such as a URL, is no comment.
function withoutComments(text, python) {
  const tokens = python
    ? /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#.*/g
    : /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/.*|\/\*[\s\S]*?\*\//g;
  return text.replace(tokens, token =>
    /^(?:#|\/[/*]|"""|''')/.test(token) ? token.replace(/[^\n]/g, ' ') : token);
}

function envReads(path, content) {
  const python = /\.py$/i.test(path);
  if (!python && !/\.[cm]?[jt]sx?$/i.test(path)) return [];
  if (!(python ? /getenv|environ/ : /\benv\b/).test(content)) return [];
  const code = withoutComments(content, python);
  const reads = [];
  for (const pattern of python ? pythonReads : scriptReads) {
    for (const match of code.matchAll(pattern)) {
      // An assignment sets the variable.
      if (/^(?:\])?\s*(?:[|&?]{2})?=(?![=>])/.test(code.slice(match.index + match[0].length))) continue;
      reads.push({ key: match.at(-1), index: match.index });
    }
  }
  if (!python) {
    for (const match of code.matchAll(destructured)) {
      for (const part of match[1].split(',')) {
        const key = /^\s*([A-Za-z_]\w*)\s*(?:[:=]|$)/.exec(part)?.[1];
        if (key) reads.push({ key, index: match.index });
      }
    }
  }
  reads.sort((a, b) => a.index - b.index);
  let offset = 0;
  let line = 1;
  return reads.map(({ key, index }) => {
    while (offset < index) {
      if (code[offset++] === '\n') line++;
    }
    return { key, line };
  });
}

/**
 * Compare the variables read in sources with the nearest .env.example in the
 * same or a parent directory. Returns names and source lines, never values.
 */
export function undocumentedEnvKeys(entries, sources) {
  const examples = new Map();
  for (const [path, content] of entries) {
    if (!/(?:^|\/)\.env\.example$/.test(path)) continue;
    const keys = new Set();
    // A commented-out key documents an optional variable.
    for (const match of content.matchAll(/^[ \t]*(?:#+[ \t]*)?(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*=/gm)) keys.add(match[1]);
    examples.set(path.slice(0, -'.env.example'.length), { path, keys, missing: new Map() });
  }
  if (!examples.size) return [];

  for (const [path, content] of sources) {
    let directory = path;
    let example;
    do {
      directory = directory.replace(/[^/]*\/?$/, '');
      example = examples.get(directory);
    } while (!example && directory);
    if (!example) continue;
    for (const { key, line } of envReads(path, content)) {
      if (example.keys.has(key) || provided.has(key.toUpperCase()) || providedPrefix.test(key) || example.missing.has(key)) continue;
      example.missing.set(key, { key, path, line });
    }
  }
  return [...examples.values()].filter(({ missing }) => missing.size)
    .map(({ path, missing }) => ({ path, missing: [...missing.values()] }));
}
