import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { analyze as browserAnalyze } from '../docs/analyze.js';
import { localizeReport } from '../docs/i18n.js';

const mit = `MIT License

Copyright (c) 2026 Example

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction.

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
`;
const isc = `ISC License

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.
`;
const zeroBsd = `Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS".
`;
const apache = `                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/
`;
const gpl3 = `                    GNU GENERAL PUBLIC LICENSE
                       Version 3, 29 June 2007
`;
const lgpl3 = `                   GNU LESSER GENERAL PUBLIC LICENSE
                       Version 3, 29 June 2007

  This version of the GNU Lesser General Public License incorporates
the terms and conditions of version 3 of the GNU General Public
License, supplemented by the additional permissions listed below.
`;
const bsd = clause3 => `Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:
1. Redistributions of source code must retain the above copyright notice.
${clause3 ? '3. Neither the name of the copyright holder nor the names of its contributors may be used.\n' : ''}`;

const manifest = license => JSON.stringify({ name: 'demo', license }, null, 2) + '\n';
const mismatches = files => analyze(files).findings.filter(f => f.id.startsWith('license.mismatch'));

test('a package.json license that differs from the license text is a medium finding at the field', () => {
  const files = { 'package.json': manifest('ISC'), LICENSE: mit };
  const [finding, ...rest] = analyze(files, [], Object.keys(files), new Map(), undefined, { includeLocations: true })
    .findings.filter(f => f.id.startsWith('license.mismatch'));
  assert.equal(rest.length, 0);
  assert.equal(finding.id, 'license.mismatch:package.json');
  assert.equal(finding.priority, 'medium');
  assert.deepEqual(finding.evidence, ['package.json: "license": "ISC"', 'LICENSE: MIT']);
  assert.deepEqual(finding.locations, [{ path: 'package.json', line: 3 }]);
  assert.deepEqual(browserAnalyze(files), analyze(files));
  const pt = localizeReport(analyze(files), 'pt-BR').findings.find(f => f.id === finding.id);
  assert.notEqual(pt.title, finding.title);
  assert.notEqual(pt.action, finding.action);
});

test('common license texts are recognized and matched across SPDX spellings', () => {
  for (const [license, text] of [
    ['MIT', mit], ['MIT License', mit], ['ISC', isc], ['0BSD', zeroBsd],
    ['Apache-2.0', apache], ['Apache 2.0', apache], ['GPL-3.0-or-later', gpl3], ['GPL-3.0-only', gpl3],
    ['GPLv3', gpl3], ['LGPL-3.0-or-later', lgpl3], ['BSD-3-Clause', bsd(true)], ['BSD-2-Clause', bsd(false)],
  ]) assert.deepEqual(mismatches({ 'package.json': manifest(license), 'LICENSE.md': text }), [], license);
  for (const [license, text] of [
    ['MIT', isc], ['ISC', zeroBsd], ['Apache-2.0', mit], ['GPL-3.0-or-later', mit], ['GPL-2.0', gpl3], ['GPL-3.0', lgpl3],
    ['BSD-2-Clause', bsd(true)], ['BSD-3-Clause', bsd(false)], ['CC0-1.0', mit],
  ]) assert.equal(mismatches({ 'package.json': manifest(license), LICENSE: text }).length, 1, license);
  assert.equal(mismatches({ 'package.json': JSON.stringify({ license: { type: 'ISC' } }), LICENSE: mit }).length, 1);
});

test('any recognized license file in the directory can match, as in an LGPL project with COPYING', () => {
  assert.deepEqual(mismatches({ 'package.json': manifest('LGPL-3.0'), COPYING: gpl3, 'COPYING.LESSER': lgpl3 }), []);
  assert.equal(mismatches({ 'package.json': manifest('MIT'), COPYING: gpl3, 'COPYING.LESSER': lgpl3 })[0].evidence.length, 3);
});

test('nothing is compared without a recognized text or a single declared license', () => {
  for (const license of ['MIT OR Apache-2.0', '(MIT AND ISC)', 'GPL-2.0 WITH Classpath-exception-2.0', 'UNLICENSED',
    'SEE LICENSE IN LICENSE.txt', 'BSD', 'GPL', '', 7])
    assert.deepEqual(mismatches({ 'package.json': manifest(license), LICENSE: mit }), [], String(license));
  assert.deepEqual(mismatches({ 'package.json': manifest('MIT'), LICENSE: 'Custom terms written by the author.' }), []);
  assert.deepEqual(mismatches({ 'package.json': manifest('MIT') }), []);
  assert.deepEqual(mismatches({ 'package.json': '{ not json', LICENSE: mit }), []);
});

test('each workspace package is compared with the license file in its own directory', () => {
  const files = {
    'package.json': manifest('MIT'), LICENSE: mit,
    'packages/a/package.json': manifest('ISC'), 'packages/a/LICENSE': mit,
    'packages/b/package.json': manifest('ISC'),
  };
  assert.deepEqual(mismatches(files).map(f => f.id), ['license.mismatch:packages/a/package.json']);
});

test('the rule honors severity overrides', () => {
  const files = { 'package.json': manifest('ISC'), LICENSE: mit };
  for (const [level, expected] of [['off', []], ['high', ['high']]]) {
    const config = JSON.stringify({ severity: { 'license.mismatch': level } });
    assert.deepEqual(mismatches({ ...files, '.reporeliefrc.json': config }).map(f => f.priority), expected);
  }
});
