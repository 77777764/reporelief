import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const formats = new Map([['markdown', 'md'], ['json', 'json'], ['sarif', 'sarif']]);

function audit() {
  const {
    GITHUB_WORKSPACE, GITHUB_OUTPUT, RUNNER_TEMP,
    REPORELIEF_DIRECTORY, REPORELIEF_FORMAT, REPORELIEF_FAIL_ON,
  } = process.env;
  const extension = formats.get(REPORELIEF_FORMAT);
  if (!extension) throw new Error('Choose markdown, json, or sarif for the report format.');
  if (REPORELIEF_FAIL_ON && !['high', 'medium', 'low'].includes(REPORELIEF_FAIL_ON)) {
    throw new Error('Choose high, medium, or low for the threshold.');
  }
  if (!GITHUB_WORKSPACE || !GITHUB_OUTPUT || !RUNNER_TEMP) {
    throw new Error('The audit action requires a GitHub Actions workspace and runner output paths.');
  }

  const workspace = realpathSync(GITHUB_WORKSPACE);
  const requested = REPORELIEF_DIRECTORY || '.';
  if (isAbsolute(requested)) throw new Error('Use a directory relative to the GitHub workspace.');
  const directory = realpathSync(resolve(workspace, requested));
  const location = relative(workspace, directory);
  if (location === '..' || location.startsWith(`..${sep}`) || isAbsolute(location) || !statSync(directory).isDirectory()) {
    throw new Error('Choose a directory inside the GitHub workspace.');
  }

  const report = join(mkdtempSync(join(RUNNER_TEMP, 'reporelief-')), `maintenance.${extension}`);
  const cli = fileURLToPath(new URL('../bin/reporelief.js', import.meta.url));
  const args = [cli, directory, '--format', REPORELIEF_FORMAT, '--output', report];
  if (REPORELIEF_FAIL_ON) args.push('--fail-on', REPORELIEF_FAIL_ON);
  const { status } = spawnSync(process.execPath, args, { stdio: 'ignore' });
  if (status !== 0 && status !== 2) {
    throw new Error('The audit could not complete. Check the repository configuration and try the CLI locally for details.');
  }

  appendFileSync(GITHUB_OUTPUT, `report=${report}\n`);
  return status;
}

try {
  process.exitCode = audit();
} catch (error) {
  console.error(error.code ? `RepoRelief: could not access the workspace or write the report (${error.code}).` : `RepoRelief: ${error.message}`);
  process.exitCode = 1;
}
