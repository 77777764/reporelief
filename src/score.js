// Points per finding, and the most that one rule family can take. The cap keeps
// a single repeated signal, such as many TODO markers, from deciding the score.
const points = { high: 15, medium: 5, low: 1 };
const familyLimit = 20;
const grades = [[90, 'A'], [80, 'B'], [70, 'C'], [60, 'D'], [0, 'F']];

export function healthScore(findings) {
  const families = new Map();
  for (const { id, priority } of findings) {
    const rule = id.split(':', 1)[0];
    families.set(rule, Math.min(familyLimit, (families.get(rule) ?? 0) + points[priority]));
  }
  const deductions = [...families]
    .map(([rule, lost]) => ({ rule, points: lost }))
    .sort((a, b) => b.points - a.points || (a.rule < b.rule ? -1 : 1));
  const value = Math.max(0, 100 - deductions.reduce((sum, { points: lost }) => sum + lost, 0));
  return { value, grade: grades.find(([least]) => value >= least)[1], deductions };
}

export function scoreSummary({ value, grade, deductions }) {
  const lost = deductions.map(({ rule, points: lost }) => `${rule} -${lost}`).join(', ');
  return `Health score: ${value}/100 (${grade})${lost ? `. Points lost: ${lost}` : ''}`;
}

export function findingCounts(findings) {
  const counts = { total: findings.length, high: 0, medium: 0, low: 0 };
  for (const { priority } of findings) {
    if (priority in counts) counts[priority] += 1;
  }
  return counts;
}

export function summaryLine(findings, score = healthScore(findings)) {
  const counts = findingCounts(findings);
  const label = counts.total === 1 ? 'finding' : 'findings';
  return `Health score: ${score.value}/100 (${score.grade}) | ${counts.total} ${label} (${counts.high} high, ${counts.medium} medium, ${counts.low} low)`;
}
