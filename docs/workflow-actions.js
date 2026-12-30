import { workflowLines } from './setup-versions.js';

const workflow = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const usesLine = /^(["']?)uses\1\s*:\s*(["']?)([\w.-]+\/[\w.-]+)(?:\/[\w./-]+)?@v?(\d+)(?:\.\d+)*\2\s*(?:#.*)?$/;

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
    for (const { line, rest } of workflowLines(text)) {
      const [, , , action, major] = usesLine.exec(rest) ?? [];
      const since = supportedSince.get(action?.toLowerCase());
      if (since && Number(major) < since) uses.push({ line, action, major: Number(major), since });
    }
    if (uses.length) outdated.push({ path, uses });
  }
  return outdated;
}
