// Find setup-node, setup-python and setup-go steps in workflow files that name no version.
// This reads indentation, not full YAML. Inputs written as aliases or in braces are left alone.
const setupStep = /^(["']?)uses\1\s*:\s*(["']?)actions\/setup-(node|python|go)@[^\s"'#]+\2\s*(?:#.*)?$/i;

// Split a line into the column of its key or value, whether it starts a list item, and its text.
function readLine(text) {
  const [, indent, dashes, rest] = text.match(/^(\s*)((?:-\s+)*)(.*)$/);
  return { column: indent.length + dashes.length, item: dashes ? indent.length : -1, rest };
}

export function workflowLines(content) {
  const lines = [];
  let block = -1;
  for (const [index, text] of content.split(/\r\n|\n|\r/).entries()) {
    if (!text.trim()) continue;
    // The text of a multi-line string, such as a run script, is not workflow syntax.
    if (block >= 0 && text.search(/\S/) > block) continue;
    block = -1;
    const line = { ...readLine(text), line: index + 1 };
    if (line.rest.startsWith('#')) continue;
    if (/(?:^|:\s+)[|>][-+\d]*\s*(?:#.*)?$/.test(line.rest)) block = line.column;
    lines.push(line);
  }

  return lines;
}

function stepsWithoutVersion(content) {
  const lines = workflowLines(content);
  const missing = [];
  for (const [index, { column, line, rest }] of lines.entries()) {
    const name = rest.match(setupStep)?.[3].toLowerCase();
    if (!name) continue;
    let start = index;
    while (start > 0 && (lines[start].item < 0 || lines[start].item >= column) && lines[start - 1].column >= column) start--;
    let end = index + 1;
    while (end < lines.length && lines[end].column >= column && (lines[end].item < 0 || lines[end].item >= column)) end++;
    const step = lines.slice(start, end);
    const at = step.findIndex(item => item.column === column && /^(["']?)with\1\s*:/.test(item.rest));
    if (at >= 0) {
      if (!/:\s*(?:#.*)?$/.test(step[at].rest)) continue;
      const after = step.slice(at + 1);
      const next = after.findIndex(item => item.column <= column);
      const inputs = next < 0 ? after : after.slice(0, next);
      const version = new RegExp(`^(["']?)(?:${name}-version(?:-file)?|<<)\\1\\s*:`, 'i');
      if (inputs.some(item => version.test(item.rest))) continue;
    }
    missing.push({ name, line });
  }
  return missing;
}

export function unversionedSetups(entries, hasFile) {
  return entries
    .filter(([path]) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path))
    .flatMap(([path, content]) => stepsWithoutVersion(content)
      // setup-python reads a root .python-version file when no input is set.
      .filter(({ name }) => name !== 'python' || !hasFile('.python-version'))
      .map(step => ({ path, ...step })));
}
