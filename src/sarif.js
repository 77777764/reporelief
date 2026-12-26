const levels = { high: 'error', medium: 'warning', low: 'note' };
const uri = path => path.split('/').map(part => encodeURIComponent(part.toWellFormed())).join('/');

export function toSarif({ findings }) {
  const rules = [];
  const ruleIndexes = new Map();
  const results = [];

  for (const finding of findings) {
    const ruleId = finding.id.split(':', 1)[0];
    const level = levels[finding.priority];
    if (!ruleIndexes.has(ruleId)) {
      ruleIndexes.set(ruleId, rules.length);
      rules.push({ id: ruleId, shortDescription: { text: finding.title } });
    }
    const locations = finding.locations ?? [];
    // Report each actionable location separately. A repository-wide finding
    // has no real file (or its normalized path is ambiguous), so keep it
    // without fabricating an artifact or line.
    for (const [index, location] of (locations.length ? locations : [null]).entries()) {
      const evidence = locations.length > 1 ? finding.evidence[index] : finding.evidence.join('\n');
      const result = {
        ruleId, ruleIndex: ruleIndexes.get(ruleId), level,
        message: { text: [finding.title, evidence, finding.action].join('\n') }
      };
      if (location) {
        const physicalLocation = { artifactLocation: { uri: uri(location.path) } };
        if (location.line !== undefined) physicalLocation.region = { startLine: location.line };
        result.locations = [{ physicalLocation }];
      }
      results.push(result);
    }
  }

  return {
    $schema: 'https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/schemas/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [{ tool: { driver: { name: 'RepoRelief', rules } }, results }]
  };
}
