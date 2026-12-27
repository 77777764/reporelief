// Single-file HTML report. Styles, script and data are all inline, so the file
// opens from disk without network access, accounts or tracking.
const escapeHtml = value => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');

const singleLine = value => String(value).replace(/[\r\n]+/g, ' ');
const priorityLabels = { high: 'High', medium: 'Medium', low: 'Low' };

const style = `
:root { color-scheme: light dark; --bg: #f6f7f9; --panel: #ffffff; --text: #172027; --muted: #56646f; --line: #d8dee4; --accent: #0b6e4f; --high: #b42318; --medium: #b54708; --low: #175cd3; }
@media (prefers-color-scheme: dark) { :root { --bg: #10161c; --panel: #172029; --text: #e7edf3; --muted: #9fb0bf; --line: #2c3a46; --accent: #5fd3a6; --high: #ff8f85; --medium: #f5b95f; --low: #8ab8ff; } }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 960px; margin: 0 auto; padding: 32px 20px 56px; }
header h1 { margin: 4px 0 8px; font-size: 2rem; line-height: 1.15; }
.eyebrow { margin: 0; color: var(--accent); font-weight: 700; letter-spacing: .06em; text-transform: uppercase; font-size: .78rem; }
.summary, .score, .status { color: var(--muted); }
.score strong { color: var(--text); }
.controls { margin: 24px 0 8px; display: grid; gap: 12px; }
.controls label { display: grid; gap: 6px; font-weight: 600; }
input[type="search"] { font: inherit; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--line); background: var(--panel); color: var(--text); }
.pills { display: flex; flex-wrap: wrap; gap: 8px; }
.pill { font: inherit; cursor: pointer; padding: 6px 12px; border-radius: 999px; border: 1px solid var(--line); background: var(--panel); color: var(--text); }
.pill[aria-pressed="true"] { border-color: var(--accent); color: var(--accent); font-weight: 700; }
.count { color: var(--muted); font-weight: 400; }
.file-group { margin-top: 24px; }
.file-group h2 { font-size: 1.05rem; margin: 0 0 8px; padding-bottom: 6px; border-bottom: 1px solid var(--line); word-break: break-word; }
.finding { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; margin: 0 0 10px; }
.finding h3 { margin: 0 0 8px; font-size: 1rem; }
.badge { display: inline-block; font-size: .72rem; letter-spacing: .04em; text-transform: uppercase; margin-right: 6px; }
.badge.high { color: var(--high); } .badge.medium { color: var(--medium); } .badge.low { color: var(--low); }
.evidence { margin: 0 0 8px; padding-left: 20px; }
code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: .88em; word-break: break-word; }
.action { margin: 0; }
.panel { margin-top: 28px; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
.panel h2 { margin: 0 0 8px; font-size: 1.05rem; }
.panel h3 { margin: 10px 0 4px; font-size: .95rem; }
.empty { color: var(--muted); }
footer { margin-top: 32px; color: var(--muted); font-size: .85rem; }
`;

const script = `
(function () {
  var input = document.getElementById('search');
  var buttons = Array.prototype.slice.call(document.querySelectorAll('[data-filter]'));
  var groups = Array.prototype.slice.call(document.querySelectorAll('.file-group'));
  var findings = Array.prototype.slice.call(document.querySelectorAll('.finding'));
  var status = document.getElementById('status');
  var empty = document.getElementById('empty');
  var priority = 'all';
  function apply() {
    var query = input.value.trim().toLowerCase();
    var shown = 0;
    groups.forEach(function (group) {
      var visible = 0;
      Array.prototype.forEach.call(group.querySelectorAll('.finding'), function (finding) {
        var match = (priority === 'all' || finding.getAttribute('data-priority') === priority) &&
          (!query || finding.getAttribute('data-search').indexOf(query) !== -1);
        finding.hidden = !match;
        if (match) visible++;
      });
      group.hidden = visible === 0;
      shown += visible;
    });
    status.textContent = 'Showing ' + shown + ' of ' + findings.length + ' findings';
    empty.hidden = shown !== 0;
  }
  buttons.forEach(function (button) {
    button.addEventListener('click', function () {
      priority = button.getAttribute('data-filter');
      buttons.forEach(function (other) {
        other.setAttribute('aria-pressed', other === button ? 'true' : 'false');
      });
      apply();
    });
  });
  input.addEventListener('input', apply);
})();
`;

const renderFinding = (finding, file) => {
  const priority = escapeHtml(finding.priority);
  const search = [finding.priority, finding.title, finding.action, file, ...(finding.evidence ?? [])].join(' ').toLowerCase();
  const evidence = (finding.evidence ?? []).map(item => `<li><code>${escapeHtml(singleLine(item))}</code></li>`).join('');
  return `<article class="finding" data-priority="${priority}" data-search="${escapeHtml(search)}">
<h3><span class="badge ${priority}">${escapeHtml(priorityLabels[finding.priority] ?? finding.priority)}</span>${escapeHtml(finding.title)}</h3>
<ul class="evidence">${evidence}</ul>
<p class="action">${escapeHtml(finding.action)}</p>
</article>`;
};

function groupedFindings(findings) {
  const groups = new Map();
  for (const finding of findings) {
    // Findings without a real file location belong to one repository-wide group.
    const file = finding.locations?.[0]?.path ?? '';
    if (!groups.has(file)) groups.set(file, []);
    groups.get(file).push(finding);
  }
  return [...groups].sort(([left], [right]) =>
    left === '' ? 1 : right === '' ? -1 : left < right ? -1 : left > right ? 1 : 0);
}

const list = items => items.map(item => `<li>${escapeHtml(singleLine(item))}</li>`).join('\n');

export function toHtml(report) {
  const { summary = {}, findings = [], changePlan = {}, limitations = [], score } = report;
  const counts = { high: 0, medium: 0, low: 0 };
  for (const finding of findings) counts[finding.priority] = (counts[finding.priority] ?? 0) + 1;
  const scoreMarkup = score
    ? `<p class="score">Health score: <strong>${escapeHtml(score.value)}/100 (${escapeHtml(score.grade)})</strong>${score.deductions?.length ? ` · Points lost: ${escapeHtml(score.deductions.map(({ rule, points }) => `${rule} -${points}`).join(', '))}` : ''}</p>`
    : '';
  const pills = [['all', 'All', findings.length], ...['high', 'medium', 'low'].map(priority => [priority, priorityLabels[priority], counts[priority]])]
    .map(([value, label, count]) =>
      `<button type="button" class="pill" data-filter="${value}" aria-pressed="${value === 'all'}">${label} <span class="count">${count}</span></button>`)
    .join('\n');
  const groups = groupedFindings(findings).map(([file, items]) =>
    `<section class="file-group">
<h2>${escapeHtml(file || 'Repository-wide')} <span class="count">${items.length}</span></h2>
${items.map(finding => renderFinding(finding, file)).join('\n')}
</section>`).join('\n');
  const findingsMarkup = findings.length
    ? `<section class="controls" aria-label="Filter findings">
<label for="search">Search findings<input id="search" type="search" placeholder="Title, file, evidence or next step" autocomplete="off"></label>
<div class="pills" role="group" aria-label="Filter by severity">
${pills}
</div>
<p id="status" class="status" role="status" aria-live="polite">Showing ${findings.length} of ${findings.length} findings</p>
</section>
${groups}
<p id="empty" class="empty" hidden>No findings match this filter.</p>
<script>${script}</script>`
    : '<p class="empty">No findings.</p>';
  const review = changePlan.checklist?.length
    ? `<h3>Checklist</h3>\n<ul>\n${list(changePlan.checklist)}\n</ul>`
    : '';
  const relatedTests = changePlan.relatedTests?.length
    ? `<ul>\n${list(changePlan.relatedTests)}\n</ul>`
    : '<p>No related tests identified.</p>';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>RepoRelief maintenance report</title>
<style>${style}</style>
</head>
<body>
<main>
<header>
<p class="eyebrow">RepoRelief</p>
<h1>Maintenance report</h1>
<p class="summary">${escapeHtml(summary.files ?? 0)} files · ${escapeHtml(summary.sourceFiles ?? 0)} source files · ${escapeHtml(summary.testFiles ?? 0)} test files · ${escapeHtml(summary.findings ?? findings.length)} findings</p>
${scoreMarkup}
</header>
${findingsMarkup}
<section class="panel">
<h2>Change review</h2>
${review}
<h3>Related tests (filename and directory heuristic)</h3>
${relatedTests}
</section>
<section class="panel">
<h2>Limits</h2>
<ul>
${list(limitations)}
</ul>
</section>
<footer>Generated with RepoRelief. This file is self-contained and makes no network requests.</footer>
</main>
</body>
</html>
`;
}
