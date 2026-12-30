function field(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function toCsv({ findings }) {
  const rows = ['severity,rule_id,file,line,message'];
  for (const { priority, id, locations = [], title } of findings) {
    const rule = id.split(':', 1)[0];
    // Keep repository-wide findings even when there is no file to report.
    for (const location of locations.length ? locations : [null]) {
      rows.push([priority, rule, location?.path, location?.line, title].map(field).join(','));
    }
  }
  return rows.join('\r\n') + '\r\n';
}
