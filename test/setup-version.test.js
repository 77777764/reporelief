import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { analyze as browserAnalyze } from '../docs/analyze.js';

const path = '.github/workflows/check.yml';
const workflow = `jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/setup-node@v4
      - name: Set up Python
        uses: "actions/setup-python@v5" # python-version: 3
        with:
          cache: pip
      - uses: actions/setup-go@v5
      - uses: actions/setup-node@v4
        with:
          node-version: \${{ matrix.node }}
`;
const ids = files => analyze(files).findings.map(item => item.id).filter(id => id.startsWith('ci.setup-version:'));

test('reports the uses line of each setup step missing a version', () => {
  const files = { [path]: workflow };
  assert.deepEqual(ids(files), [5, 7, 10].map(line => `ci.setup-version:${path}:${line}`));
  assert.deepEqual(browserAnalyze(files), analyze(files));
});

test('version files, expressions and ambiguous input mappings are left alone', () => {
  const yaml = `jobs:
  build:
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
      - uses: actions/setup-go@v5
        with:
          go-version-file: go.mod
      - uses: actions/setup-python@v5
        with:
          python-version: "3.13"
      - uses: actions/setup-node@v4
        with: *inputs
      - uses: actions/setup-go@v5
        with: {go-version: stable}
      - run: |
          - uses: actions/setup-python@v5
      - uses: other/setup-node@v4
`;
  assert.deepEqual(ids({ '.github/workflows/test.yaml': yaml, 'other.yml': workflow }), []);
});

test('inputs may come before uses, and nested values are not mistaken for inputs', () => {
  const yaml = `jobs:
  build:
    steps:
    - with:
        node-version: 22
      uses: actions/setup-node@v4
    - with:
        cache-dependency-path: |
          node-version: 22
      uses: actions/setup-node@v4
    - uses: actions/setup-go@v5
      env:
        go-version: '1.24'
    - name: go-version
`;
  assert.deepEqual(ids({ [path]: yaml }), [10, 11].map(line => `ci.setup-version:${path}:${line}`));
  assert.deepEqual(ids({ [path]: yaml.replaceAll('\n', '\r\n') }), ids({ [path]: yaml }));
});

test('a root .python-version file covers setup-python only', () => {
  const files = { [path]: workflow, '.python-version': '3.13\n' };
  assert.deepEqual(ids(files), [5, 10].map(line => `ci.setup-version:${path}:${line}`));
  assert.deepEqual(ids({ [path]: workflow, 'app/.python-version': '3.13\n' }).length, 3);
});
