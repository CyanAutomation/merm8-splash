import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const expectedVersion = '4.0.1';
const platformPackages = [
  '@fallow-cli/darwin-arm64', '@fallow-cli/darwin-x64',
  '@fallow-cli/linux-arm64-gnu', '@fallow-cli/linux-arm64-musl',
  '@fallow-cli/linux-x64-gnu', '@fallow-cli/linux-x64-musl',
  '@fallow-cli/win32-arm64-msvc', '@fallow-cli/win32-x64-msvc',
];

const readJson = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
const sharedAttribution = [
  'dead_code_introduced', 'dead_code_inherited',
  'complexity_introduced', 'complexity_inherited', 'complexity_worsened',
  'duplication_introduced', 'duplication_inherited',
  'styling_introduced', 'styling_inherited', 'duplication_demoted',
  'diff_risk_introduced',
];

test('locks the exact Fallow CLI and every native platform package at 4.0.1', () => {
  const manifest = readJson('package.json');
  const lock = readJson('package-lock.json');
  const installed = readJson('node_modules/fallow/package.json');
  const lockedFallow = lock.packages['node_modules/fallow'];

  assert.equal(manifest.devDependencies.fallow, expectedVersion);
  assert.equal(lock.packages[''].devDependencies.fallow, expectedVersion);
  assert.equal(lockedFallow.version, expectedVersion);
  assert.match(lockedFallow.integrity, /^sha512-[A-Za-z0-9+/]+=*$/);
  assert.equal(installed.version, expectedVersion);
  assert.deepEqual(Object.keys(lockedFallow.optionalDependencies).sort(), platformPackages.sort());
  for (const name of platformPackages) {
    assert.equal(lockedFallow.optionalDependencies[name], expectedVersion, name);
    const entry = lock.packages['node_modules/' + name];
    assert.equal(entry.version, expectedVersion, name);
    assert.match(entry.integrity, /^sha512-[A-Za-z0-9+/]+=*$/, name);
  }
});

test('captures genuine no-coverage v3 and v4 audits with unchanged advisory results', () => {
  const v3 = readJson('scripts/fixtures/fallow-v3.59.1-pass.json');
  const v4 = readJson('scripts/fixtures/fallow-v4.0.1-pass.json');

  assert.equal(v3.version, '3.59.1');
  assert.equal(v4.version, expectedVersion);
  for (const report of [v3, v4]) {
    assert.equal(report.kind, 'audit');
    assert.equal(report.command, 'audit');
    assert.equal(report.verdict, 'pass');
    assert.equal(report.attribution.gate, 'new-only');
    assert.equal(report.gate_outcomes['audit-verdict'].status, report.verdict);
    assert.equal(report.gate_outcomes['audit-verdict'].enforced, true);
  }
  assert.equal(v4.protocol_version, 1);
  assert.equal(v4.schema_version, 1);
  assert.equal(v4.exit_code, 0);
  assert.doesNotMatch(JSON.stringify(v4), /"coverage_source":"measured"/);
  assert.equal(v4.base_ref, v3.base_ref);
  assert.equal(v4.head_sha, v3.head_sha);
  assert.deepEqual(Object.fromEntries(sharedAttribution.map(key => [key, v4.attribution[key]])),
    Object.fromEntries(sharedAttribution.map(key => [key, v3.attribution[key]])));
  assert.deepEqual(v4.gate_outcomes, v3.gate_outcomes);
  for (const [before, after] of [
    [v3.complexity.summary, v4.health.summary],
  ]) {
    for (const key of [
      'max_cyclomatic_threshold', 'max_cognitive_threshold', 'max_crap_threshold',
      'max_unit_size_threshold', 'severity_critical_count', 'severity_high_count',
      'severity_moderate_count',
    ]) assert.equal(after[key], before[key], key);
  }
});

test('the Fallow workflow checks exact PR commits and retains a required seven-day artifact', () => {
  const workflow = readFileSync(join(root, '.github/workflows/fallow.yml'), 'utf8');
  assert.match(workflow, /npm ci --ignore-scripts/);
  assert.match(workflow, /node --test scripts\/fallow-upgrade-contract\.test\.mjs/);
  assert.match(workflow, /PR_HEAD_SHA:\s*\$\{\{ github\.event\.pull_request\.head\.sha \}\}/);
  assert.match(workflow, /git merge-base --all/);
  assert.match(workflow, /base_candidates\[0\].*\^\[0-9a-f\]\{40\}\$/s);
  assert.match(workflow, /retention-days: 7/);
  assert.match(workflow, /if-no-files-found: error/);
});

test('the installed CLI exposes the locked exact version', () => {
  const cli = join(root, 'node_modules', '.bin', 'fallow');
  const result = spawnSync(cli, ['--version'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match((result.stdout + result.stderr).trim(), new RegExp('(?:^|\\s)' + expectedVersion + '(?:\\s|$)'));
});
