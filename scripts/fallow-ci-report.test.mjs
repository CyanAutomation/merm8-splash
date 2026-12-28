import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { artifactReport, classifyAudit, summarize } from './fallow-ci-report.mjs';

const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const sample = verdict => ({
  kind: 'audit', protocol_version: 1, command: 'audit', schema_version: 1,
  version: '4.0.1', exit_code: verdict === 'fail' ? 1 : 0, verdict,
  changed_files_count: 2, base_ref: base, head_sha: head.slice(0, 7),
  summary: {
    dead_code_findings: 0, dead_code_has_errors: false,
    complexity_findings: 0, duplication_clone_groups: 0,
    invalid_suppression_marker_findings: 0, invalid_threshold_override_findings: 0,
    total_findings: 0, by_rule: {},
  },
  dead_code: {
    schema_version: 1, version: '4.0.1', elapsed_ms: 0, total_findings: 0,
    summary: {
      total_findings: 0, unused_files: 0, unused_exports: 0, unused_types: 0,
      private_type_leaks: 0, deprecated_exports_in_use: 0, unused_dependencies: 0,
      unused_enum_members: 0, unused_class_members: 0, unresolved_imports: 0,
      unlisted_dependencies: 0, duplicate_exports: 0, type_only_dependencies: 0,
      test_only_dependencies: 0, dev_dependencies_in_production: 0, stale_suppressions: 0,
      unused_catalog_entries: 0, empty_catalog_groups: 0, unresolved_catalog_references: 0,
      unused_dependency_overrides: 0, misconfigured_dependency_overrides: 0, by_rule: {},
    },
    findings: [],
  },
  duplication: {
    schema_version: 1, near_clone_groups: [], clone_families: [],
    stats: {
      total_files: 0, files_with_clones: 0, total_lines: 0, duplicated_lines: 0,
      total_tokens: 0, duplicated_tokens: 0, clone_groups: 0, clone_families: 0,
      clone_instances: 0, duplication_percentage: 0,
    },
    findings: [], summary: { by_rule: {}, total_findings: 0 },
  },
  health: {
    schema_version: 1,
    summary: {
      files_analyzed: 0, functions_analyzed: 0, functions_above_threshold: 0,
      max_cyclomatic_threshold: 20, max_cognitive_threshold: 15, max_crap_threshold: 30,
      max_unit_size_threshold: 60, severity_critical_count: 0, severity_high_count: 0,
      severity_moderate_count: 0, total_findings: 0, by_rule: {},
    },
    findings: [],
  },
  architecture: {
    schema_version: 1, total_findings: 0, findings: [],
    summary: {
      total_findings: 0, circular_dependencies: 0, re_export_cycles: 0, package_cycles: 0,
      boundary_violations: 0, boundary_coverage_violations: 0, boundary_call_violations: 0,
      policy_violations: 0, by_rule: {},
    },
  },
  type_aware: { enabled: false, version: null },
  attribution: {
    gate: 'new-only',
    dead_code_introduced: 0, dead_code_inherited: 12,
    complexity_introduced: 0, complexity_inherited: 3,
    duplication_introduced: 0, duplication_inherited: 5,
    styling_introduced: 0, styling_inherited: 0,
    duplication_demoted: 0,
    complexity_worsened: 1, diff_risk_introduced: 0,
    invalid_suppression_marker_introduced: 0, invalid_suppression_marker_inherited: 0,
    invalid_threshold_override_introduced: 0, invalid_threshold_override_inherited: 0,
  },
  gate_outcomes: { 'audit-verdict': { status: verdict, enforced: true } },
});

test('changed-file v4 reports require complete architecture and type-aware sections', () => {
  for (const mutate of [
    report => { delete report.architecture; },
    report => { report.architecture = { schema_version: 1, total_findings: 0, findings: [], summary: {} }; },
    report => { delete report.architecture.findings; },
    report => { delete report.type_aware; },
    report => { report.type_aware = { enabled: 'false', version: null }; },
    report => { delete report.dead_code.summary; },
    report => { delete report.duplication.stats; },
    report => { delete report.health.summary; },
    report => { delete report.dead_code.summary.unresolved_imports; },
  ]) {
    const report = sample('pass');
    mutate(report);
    assert.equal(classifyAudit(report, 0, base, head).exit, 2);
  }
  // No configured architecture rules is represented by a present, empty section.
  assert.equal(classifyAudit(sample('pass'), 0, base, head).label, 'Clean');
});

test('zero-change v4 reports omit analysis sections while retaining type-aware metadata', () => {
  const report = sample('pass');
  report.changed_files_count = 0;
  for (const section of ['dead_code', 'duplication', 'health', 'architecture']) delete report[section];
  assert.equal(classifyAudit(report, 0, base, head).label, 'Clean');
  delete report.type_aware;
  assert.equal(classifyAudit(report, 0, base, head).exit, 2);
});

test('v4 attribution requires mandatory counters but accepts optional complexity_worsened', () => {
  for (const key of ['duplication_demoted', 'diff_risk_introduced']) {
    const report = sample('pass');
    delete report.attribution[key];
    assert.equal(classifyAudit(report, 0, base, head).exit, 2, key);
  }
  const optional = sample('pass');
  delete optional.attribution.complexity_worsened;
  assert.equal(classifyAudit(optional, 0, base, head).label, 'Clean');
});

test('clean, warnings and introduced findings are distinct advisory outcomes', () => {
  for (const [verdict, status, label] of [['pass', 0, 'Clean'], ['warn', 0, 'Warnings'], ['fail', 1, 'Introduced findings']]) {
    const result = classifyAudit(sample(verdict), status, base, head);
    assert.equal(result.label, label);
    assert.equal(result.exit, 0);
    assert.match(summarize(result), /Dead code \| 0 \| 12/);
  }
});

test('runner errors, malformed/missing reports and mismatched verdicts fail visibly', () => {
  for (const [report, status, actualBase, actualHead] of [
    [sample('pass'), 2, base, head],
    [sample('pass'), 127, base, head],
    [undefined, 0, base, head],
    [{ verdict: 'pass' }, 0, base, head],
    [{ ...sample('pass'), protocol_version: 2 }, 0, base, head],
    [{ ...sample('pass'), schema_version: 2 }, 0, base, head],
    [{ ...sample('pass'), version: '3.59.1' }, 0, base, head],
    [{ ...sample('pass'), exit_code: 2 }, 0, base, head],
    [{ ...sample('pass'), health: undefined }, 0, base, head],
    [{ ...sample('pass'), dead_code: { schema_version: 1, unused_files: [] } }, 0, base, head],
    [{ ...sample('pass'), skipped: [{ analysis: 'health', reason: 'off-by-config' }] }, 0, base, head],
    [sample('pass'), 1, base, head],
    [sample('fail'), 0, base, head],
    [sample('pass'), 0, 'c'.repeat(40), head],
    [sample('pass'), 0, base, 'c'.repeat(40)],
    [{ ...sample('pass'), attribution: { gate: 'all' } }, 0, base, head],
    [{ ...sample('pass'), attribution: { gate: 'new-only' } }, 0, base, head],
    [{ ...sample('pass'), attribution: undefined }, 0, base, head],
    [{ ...sample('pass'), attribution: null }, 0, base, head],
    [{ ...sample('pass'), attribution: [] }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: [] }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: null }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, extra: null } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, extra: {} } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, extra: { status: 'mystery', enforced: true } } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, extra: { status: 'pass', enforced: 'false' } } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, parse: { status: 'fail', enforced: true } } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, parse: { status: 'skipped', enforced: true } } }, 0, base, head],
    [{ ...sample('pass'), workspace_diagnostics: null }, 0, base, head],
    [{ ...sample('pass'), workspace_diagnostics: [{ degrades_analysis: true }] }, 0, base, head],
  ]) {
    const result = classifyAudit(report, status, actualBase, actualHead);
    assert.equal(result.exit, 2);
    assert.equal(result.label, 'Audit execution error');
  }
});

test('pinned v4 attribution requires styling counts and preserves measured zero', () => {
  const report = sample('pass');
  assert.match(summarize(classifyAudit(report, 0, base, head)), /Styling \| 0 \| 0/);
  delete report.attribution.styling_introduced;
  assert.equal(classifyAudit(report, 0, base, head).exit, 2);
});

test('known optional gate statuses permit explicitly unenforced or skipped outcomes', () => {
  const report = sample('pass');
  report.gate_outcomes.extra = { status: 'fail', enforced: false };
  report.gate_outcomes.skipped = { status: 'skipped', enforced: false };
  assert.equal(classifyAudit(report, 0, base, head).label, 'Clean');
});

test('degrading analysis diagnostics fail closed without blocking informational diagnostics', () => {
  const report = sample('pass');
  report.workspace_diagnostics = [{ kind: 'boundaries-not-configured', path: '.', message: 'No boundaries configured.' }];
  assert.equal(classifyAudit(report, 0, base, head).exit, 0);
  report.workspace_diagnostics.push({
    kind: 'source-parse-degraded', path: 'src/a.js', message: 'Parsing degraded.', degrades_analysis: true,
  });
  assert.equal(classifyAudit(report, 0, base, head).exit, 2);
});

test('optional workspace diagnostics are omitted when empty and validated when present', () => {
  assert.equal(classifyAudit(sample('pass'), 0, base, head).label, 'Clean');
  const report = sample('pass');
  report.workspace_diagnostics = [];
  assert.equal(classifyAudit(report, 0, base, head).label, 'Clean');
  for (const diagnostic of [
    {},
    { kind: 'boundaries-not-configured', path: '.' },
    { kind: 'boundaries-not-configured', message: 'No boundaries configured.' },
    { kind: 'boundaries-not-configured', path: '.', message: 'No boundaries configured.', degrades_analysis: 'false' },
  ]) {
    const malformed = sample('pass');
    malformed.workspace_diagnostics = [diagnostic];
    assert.equal(classifyAudit(malformed, 0, base, head).exit, 2);
  }
});

test('CLI keeps verdict on summary write failure and isolates raw JSON from workflow commands', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fallow-ci-report-'));
  const script = fileURLToPath(new URL('./fallow-ci-report.mjs', import.meta.url));
  try {
    // Real checkout, so the abbreviated SHA must uniquely resolve.
    const currentHead = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const path = join(dir, 'audit.json');
    const report = { ...sample('pass'), base_ref: currentHead, head_sha: currentHead.slice(0, 7),
      details: '##[error]untrusted diagnostic\n::error::untrusted diagnostic' };
    writeFileSync(path, JSON.stringify(report));
    // A directory cannot be appended to as a file, reliably including as root.
    const run = spawnSync(process.execPath, [script, path, '0', currentHead, currentHead], {
      encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: dir },
    });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /## Fallow: Clean/);
    assert.match(run.stdout, /::warning::Could not write Fallow job summary/);
    const stop = run.stdout.match(/::stop-commands::([0-9a-f-]+)\n/);
    assert.ok(stop);
    const jsonStart = stop.index + stop[0].length;
    const resume = run.stdout.indexOf('\n::' + stop[1] + '::', jsonStart);
    assert.ok(resume > jsonStart);
    assert.match(run.stdout.slice(jsonStart, resume), /untrusted diagnostic/);

    const error = spawnSync(process.execPath, [script, path, '2', currentHead, currentHead], {
      encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: dir },
    });
    assert.equal(error.status, 2, error.stderr);
    assert.match(error.stdout, /## Fallow: Audit execution error/);
    assert.match(error.stdout, /::error::Fallow exited with status 2/);

    // A matching prefix for a fictitious commit must not be considered valid.
    report.base_ref = base;
    report.head_sha = head.slice(0, 7);
    writeFileSync(path, JSON.stringify(report));
    const unresolved = spawnSync(process.execPath, [script, path, '0', base, head], { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: dir } });
    assert.equal(unresolved.status, 2);
    assert.match(unresolved.stdout, /does not uniquely resolve/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test('CLI logs captured tool diagnostics with workflow commands disabled', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fallow-ci-diag-'));
  const script = fileURLToPath(new URL('./fallow-ci-report.mjs', import.meta.url));
  const currentHead = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const input = join(dir, 'audit.json');
  const output = join(dir, 'artifact.json');
  const diagnostics = join(dir, 'stderr.txt');
  const env = { ...process.env, GITHUB_STEP_SUMMARY: join(dir, 'test-summary.md') };
  try {
    writeFileSync(input, JSON.stringify({ ...sample('pass'), base_ref: currentHead, head_sha: currentHead.slice(0, 7) }));
    writeFileSync(diagnostics, 'some message\n::error::untrusted diagnostic\n');
    const run = spawnSync(process.execPath, [script, input, '0', currentHead, currentHead, output, diagnostics], { encoding: 'utf8', env });
    assert.equal(run.status, 0);
    const stop = run.stdout.match(/::stop-commands::([0-9a-f-]+)\n/);
    assert.ok(stop);
    const diagStart = stop.index + stop[0].length;
    const resume = run.stdout.indexOf('\n::' + stop[1] + '::', diagStart);
    assert.ok(resume > diagStart);
    assert.match(run.stdout.slice(diagStart, resume), /::error::untrusted diagnostic/);
    assert.doesNotMatch(run.stdout.slice(0, stop.index), /::error::untrusted diagnostic/);
    assert.doesNotMatch(run.stdout.slice(resume), /::error::untrusted diagnostic/);
    const missing = spawnSync(process.execPath, [script, input, '0', currentHead, currentHead, join(dir, 'missing-output.json'), join(dir, 'missing-stderr')], { encoding: 'utf8', env });
    assert.equal(missing.status, 2);
    assert.equal(existsSync(join(dir, 'missing-output.json')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('structured artifact and examples are bounded, attributed, and command-safe', () => {
  const report = sample('warn');
  report.health = { ...report.health, findings: [
    { rule: 'high-cyclomatic-complexity', details: { introduced: false, attribution: 'inherited', path: 'src/inherited.js', name: 'inherited' } },
    { rule: 'high-cyclomatic-complexity', details: { introduced: false, attribution: 'worsened', path: 'src/a.js', line: 4, name: 'f\n::error::bad`', raw: 'SECRET_FRAGMENT' } },
    ...Array.from({ length: 210 }, (_, i) => ({ rule: 'high-cyclomatic-complexity', details: { introduced: true, path: 'src/b.js', line: i + 1, name: 'newFn' + i } })),
  ] };
  report.duplication = { ...report.duplication, findings: [{ rule: 'code-duplication', details: { introduced: true, instances: [{ file: 'src/c.js', start_line: 3, fragment: 'SECRET_FRAGMENT' }] } }] };
  report.dead_code = { ...report.dead_code, findings: [{
    rule: 'unused-file', details: { introduced: true, path: 'src/unused.js', actions: ['SECRET_FRAGMENT'] },
  }] };
  const result = classifyAudit(report, 0, base, head);
  const artifact = artifactReport(result, base, head);
  assert.equal(artifact.head_sha, head);
  assert.equal(artifact.fallow_protocol_version, 1);
  assert.equal(artifact.fallow_version, '4.0.1');
  assert.equal(artifact.verdict, 'warn');
  assert.equal(artifact.findings.length, 200);
  assert.equal(artifact.findings_truncated, true);
  assert.equal(artifact.findings[0].attribution, 'worsened');
  assert.equal(artifact.findings[0].path, 'src/a.js');
  assert.doesNotMatch(JSON.stringify(artifact), /SECRET_FRAGMENT|::error::|src\/inherited/);
  const summary = summarize(result);
  assert.equal(summary.match(/^- (?:Worsened|Introduced) complexity:/gm).length, 10);
  assert.doesNotMatch(summary, /SECRET_FRAGMENT|::error::|src\/inherited/);
});

test('real locked Fallow audits verify clean, warnings, findings and execution errors in a disposable Git fixture', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fallow-ci-real-'));
  const script = fileURLToPath(new URL('./fallow-ci-report.mjs', import.meta.url));
  const fallow = fileURLToPath(new URL('../node_modules/fallow/bin/fallow', import.meta.url));
  const expectedVersion = JSON.parse(readFileSync(new URL('../node_modules/fallow/package.json', import.meta.url), 'utf8')).version;
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const path = name => join(dir, name);
  const env = { ...process.env, GITHUB_STEP_SUMMARY: path('summary.md') };
  const existing = [
    'function choose(x) {',
    ...Array.from({ length: 4 }, (_, i) => '  if (x === ' + i + ') return ' + i + ';'),
    '  return -1;',
    '}',
    'console.log(choose(Number(process.argv[2])));',
    '',
  ].join('\n');
  const commit = (name, source) => {
    writeFileSync(path('src/index.js'), source);
    git('add', 'src');
    git('commit', '-m', name);
    return git('rev-parse', 'HEAD');
  };
  const audit = ref => spawnSync(process.execPath,
    [fallow, 'audit', '--base', ref, '--gate', 'new-only', '--format', 'json'], { cwd: dir, encoding: 'utf8', env });
  const runReporter = (input, status, baseRef, headRef, artifact) =>
    spawnSync(process.execPath, [script, input, String(status), baseRef, headRef, artifact], { cwd: dir, encoding: 'utf8', env });
  try {
    git('init', '-q');
    git('config', 'user.email', 'test@example.test');
    git('config', 'user.name', 'Fallow fixture');
    mkdirSync(path('src'));
    mkdirSync(path('node_modules')); // no fixture dependencies
    writeFileSync(path('package.json'), JSON.stringify({ name: 'audit-fixture', private: true, type: 'module', main: 'src/index.js' }));
    writeFileSync(path('.fallowrc.json'), JSON.stringify({ entry: ['src/index.js'], health: { maxCognitive: 3, maxCyclomatic: 3 } }));
    git('add', 'package.json', '.fallowrc.json');
    const baseRef = commit('base', existing);

    const emptyRun = audit(baseRef);
    assert.equal(emptyRun.status, 0, emptyRun.stderr);
    const emptyReport = JSON.parse(emptyRun.stdout);
    assert.equal(emptyReport.version, expectedVersion);
    assert.equal(emptyReport.changed_files_count, 0);
    assert.equal(emptyReport.type_aware.enabled, false);
    for (const section of ['dead_code', 'duplication', 'health', 'architecture']) assert.equal(emptyReport[section], undefined);
    assert.equal(classifyAudit(emptyReport, emptyRun.status, baseRef, baseRef).label, 'Clean');

    const cases = [
      { label: 'clean', expected: 'pass', status: 0, source: existing.replace('console.log', 'console.info') },
      { label: 'warn', expected: 'warn', status: 0, source: existing.replace('  return -1;', '  if (x === 4) return 4;\n  return -1;') },
      { label: 'fail', expected: 'fail', status: 1, source: existing, orphan: true },
    ];
    for (const fixture of cases) {
      git('checkout', '--detach', baseRef);
      if (fixture.orphan) writeFileSync(path('src/unused.js'), 'export const unused = 1;\n');
      const headRef = commit(fixture.label, fixture.source);
      const run = audit(baseRef);
      assert.equal(run.status, fixture.status, run.stderr);
      const report = JSON.parse(run.stdout);
      assert.equal(report.verdict, fixture.expected);
      assert.equal(report.version, expectedVersion);
      assert.ok(report.architecture && Array.isArray(report.architecture.findings));
      assert.equal(report.type_aware.enabled, false);
      const input = path(fixture.label + '.json');
      const output = path(fixture.label + '-artifact.json');
      writeFileSync(input, run.stdout);
      const classified = runReporter(input, run.status, baseRef, headRef, output);
      assert.equal(classified.status, 0, classified.stdout + classified.stderr);
      const retained = JSON.parse(readFileSync(output, 'utf8'));
      assert.equal(retained.verdict, fixture.expected);
      assert.equal(retained.base_ref, baseRef);
      assert.equal(retained.head_sha, headRef);
      if (fixture.expected === 'warn') assert.ok(retained.findings.some(finding => finding.attribution === 'worsened' && finding.name === 'choose'));
      if (fixture.expected === 'fail') assert.ok(retained.findings.some(finding => finding.kind === 'dead_code' && finding.path === 'src/unused.js'));
      // Retention errors fail even when the underlying audit is valid.
      assert.equal(runReporter(input, run.status, baseRef, headRef, output).status, 2);
    }
    const invalid = audit('not-a-valid-ref');
    assert.equal(invalid.status, 2);
    const malformed = path('malformed.json');
    const invalidArtifact = path('invalid-artifact.json');
    writeFileSync(malformed, '{broken');
    assert.equal(runReporter(malformed, 0, baseRef, git('rev-parse', 'HEAD'), invalidArtifact).status, 2);
    assert.equal(runReporter(malformed, invalid.status, baseRef, git('rev-parse', 'HEAD'), invalidArtifact).status, 2);
    assert.equal(existsSync(invalidArtifact), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
