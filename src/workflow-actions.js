const workflow = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const usesLine = /^\s*(?:-\s+)?uses:\s*(["']?)([\w.-]+\/[\w.-]+)(?:\/[\w./-]+)?@v?(\d+)(?:\.\d+)*\1\s*(?:#.*)?$/;
const blockScalar = /^(\s*(?:-\s+)*)[^\s#][^#]*:\s*[|>][-+\d]*\s*(?:#.*)?$/;

// The first major of each action that does not need Node.js 12 or 16, taken from
// "runs.using" in its action.yml. GitHub has retired both runtimes.
const supportedSince = new Map(Object.entries({
  'actions/cache': 4,
  'actions/checkout': 4,
  'actions/configure-pages': 4,
  'actions/deploy-pages': 3,
  'actions/download-artifact': 4,
  'actions/github-script': 7,
  'actions/labeler': 5,
  'actions/setup-dotnet': 4,
  'actions/setup-go': 5,
  'actions/setup-java': 4,
  'actions/setup-node': 4,
  'actions/setup-python': 5,
  'actions/stale': 9,
  'actions/upload-artifact': 4
}));

/**
 * Find steps in GitHub Actions workflows that pin an outdated major version of
 * a well-known action. Other actions, branches and commit hashes are skipped.
 */
export function outdatedActions(entries) {
  const outdated = [];
  for (const [path, text] of entries) {
    if (!workflow.test(path)) continue;
    const uses = [];
    let block = -1;
    for (const [index, line] of text.split(/\r\n|\n|\r/).entries()) {
      if (!line.trim()) continue;
      // The text of a multi-line script is not workflow syntax.
      if (block !== -1 && line.search(/\S/) > block) continue;
      block = blockScalar.exec(line)?.[1].length ?? -1;
      const [, , action, major] = usesLine.exec(line) ?? [];
      const since = supportedSince.get(action?.toLowerCase());
      if (since && Number(major) < since) uses.push({ line: index + 1, action, major: Number(major), since });
    }
    if (uses.length) outdated.push({ path, uses });
  }
  return outdated;
}
