import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const count = value => Number.isSafeInteger(value) && value >= 0;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sha = /^[0-9a-f]{40}$/;
const expectedFallowVersion = '4.0.1';

function matchesHead(value, head) {
  return typeof value === 'string' && /^[0-9a-f]{7,40}$/.test(value) && head.startsWith(value);
}

function isAudit(report, base, head) {
  if (!record(report)) return false;
  return [
    report.kind === 'audit',
    report.command === 'audit',
    report.protocol_version === 1,
    report.schema_version === 1,
    report.version === expectedFallowVersion,
    ['pass', 'warn', 'fail'].includes(report.verdict),
    count(report.changed_files_count),
    hasTypeAwareShape(report.type_aware),
    report.base_ref === base,
    matchesHead(report.head_sha, head),
    report.attribution?.gate === 'new-only',
    hasReportShape(report),
  ].every(Boolean);
}

const summaryKeys = [
  'dead_code_findings', 'complexity_findings', 'duplication_clone_groups',
  'invalid_suppression_marker_findings', 'invalid_threshold_override_findings', 'total_findings',
];

function hasAuditSummary(summary) {
  return record(summary) && summaryKeys.every(key => count(summary[key]))
    && typeof summary.dead_code_has_errors === 'boolean' && hasRuleCounts(summary.by_rule);
}

function hasWorkspaceDiagnostics(value) {
  return value === undefined || (Array.isArray(value) && value.every(isWorkspaceDiagnostic));
}

function hasNoSkippedAnalysis(value) {
  return value === undefined || (Array.isArray(value) && value.length === 0);
}

function hasSummaryShape(report) {
  return hasAuditSummary(report.summary)
    && hasWorkspaceDiagnostics(report.workspace_diagnostics)
    && hasNoSkippedAnalysis(report.skipped);
}

function hasRuleCounts(value) {
  return record(value) && Object.values(value).every(count);
}

function hasRuleSummary(value) {
  return record(value) && count(value.total_findings) && hasRuleCounts(value.by_rule);
}

function hasCheckSummary(value) {
  const keys = [
    'total_findings', 'unused_files', 'unused_exports', 'unused_types', 'private_type_leaks',
    'deprecated_exports_in_use', 'unused_dependencies', 'unused_enum_members', 'unused_class_members',
    'unresolved_imports', 'unlisted_dependencies', 'duplicate_exports', 'type_only_dependencies',
    'test_only_dependencies', 'dev_dependencies_in_production', 'stale_suppressions',
    'unused_catalog_entries', 'empty_catalog_groups', 'unresolved_catalog_references',
    'unused_dependency_overrides', 'misconfigured_dependency_overrides',
  ];
  return record(value) && keys.every(key => count(value[key])) && hasRuleCounts(value.by_rule);
}

function hasTypeAwareShape(value) {
  return record(value) && typeof value.enabled === 'boolean'
    && (value.version === null || typeof value.version === 'string');
}

function isWorkspaceDiagnostic(value) {
  return record(value) && typeof value.kind === 'string' && value.kind.length > 0
    && typeof value.path === 'string' && typeof value.message === 'string'
    && (value.degrades_analysis === undefined || typeof value.degrades_analysis === 'boolean');
}

function hasDeadCodeSection(section) {
  return record(section) && section.schema_version === 1 && section.version === expectedFallowVersion
    && count(section.elapsed_ms) && count(section.total_findings)
    && hasCheckSummary(section.summary) && section.summary.total_findings === section.total_findings
    && Array.isArray(section.findings);
}

function hasDuplicationSection(section) {
  const statsKeys = [
    'total_files', 'files_with_clones', 'total_lines', 'duplicated_lines', 'total_tokens',
    'duplicated_tokens', 'clone_groups', 'clone_families', 'clone_instances', 'duplication_percentage',
  ];
  return record(section) && section.schema_version === 1
    && Array.isArray(section.near_clone_groups) && Array.isArray(section.clone_families)
    && record(section.stats) && statsKeys.every(key => key === 'duplication_percentage'
      ? Number.isFinite(section.stats[key]) && section.stats[key] >= 0
      : count(section.stats[key]))
    && Array.isArray(section.findings) && hasRuleSummary(section.summary);
}

function hasHealthSection(section) {
  const countKeys = [
    'files_analyzed', 'functions_analyzed', 'functions_above_threshold',
    'severity_critical_count', 'severity_high_count', 'severity_moderate_count', 'total_findings',
  ];
  const thresholdKeys = ['max_cyclomatic_threshold', 'max_cognitive_threshold', 'max_crap_threshold', 'max_unit_size_threshold'];
  return record(section) && section.schema_version === 1 && Array.isArray(section.findings)
    && record(section.summary) && countKeys.every(key => count(section.summary[key]))
    && thresholdKeys.every(key => Number.isFinite(section.summary[key]) && section.summary[key] >= 0)
    && hasRuleCounts(section.summary.by_rule);
}

function hasArchitectureSection(section) {
  const summaryKeys = [
    'total_findings', 'circular_dependencies', 're_export_cycles', 'package_cycles',
    'boundary_violations', 'boundary_coverage_violations', 'boundary_call_violations', 'policy_violations',
  ];
  return record(section) && section.schema_version === 1 && count(section.total_findings)
    && Array.isArray(section.findings) && record(section.summary)
    && summaryKeys.every(key => count(section.summary[key])) && hasRuleCounts(section.summary.by_rule)
    && section.summary.total_findings === section.total_findings;
}

function hasReportShape(report) {
  if (!hasSummaryShape(report)) return false;
  if (report.changed_files_count === 0) {
    return ['dead_code', 'duplication', 'health', 'architecture'].every(key => report[key] === undefined);
  }
  return hasDeadCodeSection(report.dead_code)
    && hasDuplicationSection(report.duplication)
    && hasHealthSection(report.health)
    && hasArchitectureSection(report.architecture);
}

function hasValidAttribution(attribution) {
  if (!record(attribution)) return false;
  const requiredCounts = [
    'dead_code_introduced', 'dead_code_inherited', 'complexity_introduced', 'complexity_inherited',
    'duplication_introduced', 'duplication_inherited', 'styling_introduced', 'styling_inherited',
    'invalid_suppression_marker_introduced', 'invalid_suppression_marker_inherited',
    'invalid_threshold_override_introduced', 'invalid_threshold_override_inherited',
    'duplication_demoted', 'diff_risk_introduced',
  ];
  return requiredCounts.every(key => count(attribution[key]))
    && (attribution.complexity_worsened === undefined || count(attribution.complexity_worsened))
    && (attribution.worsened === undefined || ['warn', 'error', 'off'].includes(attribution.worsened))
    && (attribution.worsened_diagnostic === undefined || attribution.worsened_diagnostic === null
      || typeof attribution.worsened_diagnostic === 'string');
}

function isGateOutcome(outcome) {
  return record(outcome) && ['pass', 'warn', 'fail', 'skipped'].includes(outcome.status)
    && typeof outcome.enforced === 'boolean';
}

function hasConsistentGates(report, status) {
  const gates = report.gate_outcomes;
  if (!record(gates) || !Object.values(gates).every(isGateOutcome)) return false;
  const verdictGate = gates['audit-verdict'];
  const additionalFailure = Object.entries(gates).some(([key, outcome]) =>
    key !== 'audit-verdict' && ['fail', 'skipped'].includes(outcome.status) && outcome.enforced);
  return [
    status === (report.verdict === 'fail' ? 1 : 0),
    report.exit_code === status,
    verdictGate?.status === report.verdict,
    verdictGate?.enforced === true,
    !additionalFailure,
  ].every(Boolean);
}

const list = value => Array.isArray(value) ? value : [];

function hasDegradedAnalysis(report) {
  return list(report.workspace_diagnostics)
    .some(diagnostic => diagnostic?.degrades_analysis === true);
}

export function classifyAudit(report, status, base, head) {
  const error = reason => ({ label: 'Audit execution error', reason, exit: 2 });
  if (status !== 0 && status !== 1) return error('Fallow exited with status ' + (Number.isSafeInteger(status) ? status : 'unknown') + '.');
  if (!sha.test(base) || !sha.test(head)) return error('Invalid comparison SHA.');
  if (!isAudit(report, base, head)) return error('Invalid or incomplete changed-code audit JSON.');
  if (!hasValidAttribution(report.attribution)) return error('Missing or invalid finding attribution.');
  if (hasDegradedAnalysis(report)) return error('Fallow reported degraded analysis; the audit is unverified.');
  if (!hasConsistentGates(report, status)) return error('Fallow exit status or analysis gates disagree with the audit verdict.');
  return {
    label: { pass: 'Clean', warn: 'Warnings', fail: 'Introduced findings' }[report.verdict],
    reason: { pass: 'No counted findings in the audited scope.', warn: 'Advisory warnings require review.', fail: 'Introduced findings require review (advisory, not a merge gate).' }[report.verdict],
    exit: 0,
    report,
  };
}
const maxExamples = 10;
const maxArtifactFindings = 200;
const attributionCounts = [
  'dead_code_introduced', 'dead_code_inherited',
  'complexity_introduced', 'complexity_inherited', 'complexity_worsened',
  'duplication_introduced', 'duplication_inherited', 'duplication_demoted',
  'styling_introduced', 'styling_inherited', 'diff_risk_introduced',
];

// Encode punctuation/control characters rather than letting PR-controlled
// identifiers inject Markdown or workflow commands.
function displayIdentifier(value) {
  if (typeof value !== 'string' || !value) return 'unknown';
  return value.slice(0, 160).replace(/[^A-Za-z0-9_./ -]/gu,
    character => '\\u{' + character.codePointAt(0).toString(16) + '}');
}

function location(file, line) {
  return { path: displayIdentifier(file), line: count(line) ? line : null };
}

function formatLocation({ path, line }) {
  return '`' + path + (line === null ? '' : ':' + line) + '`';
}

const complexityRules = new Set(['high-cyclomatic-complexity', 'high-cognitive-complexity', 'high-crap-score']);

function isIntroducedOrWorsened(details) {
  return details.introduced === true || details.attribution === 'worsened';
}

function complexityIdentity(details) {
  return {
    kind: 'complexity',
    attribution: details.attribution === 'worsened' ? 'worsened' : 'introduced',
    name: displayIdentifier(details.name),
    ...location(details.path, details.line),
  };
}

function* complexityIdentities(report) {
  for (const finding of list(report.health?.findings)) {
    if (!record(finding?.details) || !complexityRules.has(finding?.rule)) continue;
    if (isIntroducedOrWorsened(finding.details)) yield complexityIdentity(finding.details);
  }
}

function* duplicationIdentities(report) {
  for (const finding of list(report.duplication?.findings)) {
    const group = record(finding?.details) ? finding.details : {};
    if (finding?.rule !== 'code-duplication' || group.introduced !== true) continue;
    const locations = list(group.instances).filter(instance => typeof instance?.file === 'string').slice(0, 2);
    if (locations.length) {
      yield { kind: 'duplication', attribution: 'introduced', locations: locations.map(instance =>
        location(instance.file, instance.start_line)) };
    }
  }
}

function deadCodeIdentity(issue) {
  if (!record(issue?.details)) return null;
  const { details } = issue;
  if (details.introduced !== true || typeof details.path !== 'string') return null;
  return {
    kind: 'dead_code', attribution: 'introduced', rule: displayIdentifier(issue.rule),
    ...location(details.path, details.line),
  };
}

function* deadCodeIdentities(report) {
  for (const issue of list(report.dead_code?.findings)) {
    const identity = deadCodeIdentity(issue);
    if (identity) yield identity;
  }
}

function* findingIdentities(report) {
  yield* complexityIdentities(report);
  yield* duplicationIdentities(report);
  yield* deadCodeIdentities(report);
}

function formatFinding(finding) {
  switch (finding.kind) {
    case 'complexity':
      return (finding.attribution === 'worsened' ? 'Worsened' : 'Introduced')
        + ' complexity: ' + formatLocation(finding) + ' — `' + finding.name + '`';
    case 'duplication':
      return 'Introduced duplication: ' + finding.locations.map(formatLocation).join(' and ');
    case 'dead_code':
      return 'Introduced dead code (`' + finding.rule + '`): ' + formatLocation(finding);
  }
}

// Retain a bounded structured projection rather than copying source fragments,
// arbitrary diagnostics or suggested commands into a downloadable artifact.
export function artifactReport(result, base, head) {
  const { report } = result;
  if (!report) throw new Error('Cannot retain an invalid audit.');
  const findings = [];
  let truncated = false;
  for (const finding of findingIdentities(report)) {
    if (findings.length === maxArtifactFindings) {
      truncated = true;
      break;
    }
    findings.push(finding);
  }
  return {
    kind: 'fallow-ci-audit-summary', schema_version: 1,
    fallow_protocol_version: report.protocol_version,
    source_schema_version: report.schema_version,
    fallow_version: report.version,
    verdict: report.verdict, base_ref: base, head_sha: head,
    changed_files_count: report.changed_files_count,
    attribution: Object.fromEntries(attributionCounts.filter(key => count(report.attribution[key]))
      .map(key => [key, report.attribution[key]])),
    findings, findings_truncated: truncated,
  };
}

export function summarize(result) {
  const lines = ['## Fallow: ' + result.label, '', result.reason];
  if (result.report) {
    const { attribution, changed_files_count } = result.report;
    lines.push('', 'Changed files: ' + changed_files_count, '',
      '| Analysis | Introduced | Inherited |', '| --- | ---: | ---: |');
    for (const [key, label] of [['dead_code', 'Dead code'], ['complexity', 'Complexity'], ['duplication', 'Duplication'], ['styling', 'Styling']]) {
      const measured = suffix => count(attribution[key + '_' + suffix]) ? attribution[key + '_' + suffix] : 'Not reported';
      lines.push('| ' + label + ' | ' + measured('introduced') + ' | ' + measured('inherited') + ' |');
    }
    if (count(attribution.complexity_worsened)) lines.push('', 'Worsened complexity: ' + attribution.complexity_worsened);
    if (count(attribution.diff_risk_introduced)) lines.push('', 'Introduced diff risks: ' + attribution.diff_risk_introduced);
    const examples = [];
    for (const finding of findingIdentities(result.report)) {
      if (examples.length === maxExamples) break;
      examples.push('- ' + formatFinding(finding));
    }
    if (examples.length) lines.push('', 'Examples of introduced or worsened findings (up to 10):', '', ...examples);
    lines.push('', 'See the audit log for all findings and the CI artifact for bounded structured finding identities; inherited debt is not a merge gate.');
  }
  return lines.join('\n') + '\n';
}

function hasUniqueHead(prefix, expected) {
  try {
    // Fallow 3.57–3.59 emits an abbreviated SHA. Require it to identify exactly
    // the checked-out commit, not merely share a textual prefix with the head.
    const matches = execFileSync('git', ['rev-parse', '--disambiguate=' + prefix],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return matches === expected;
  } catch {
    return false;
  }
}

function logSummary(summary) {
  console.log(summary);
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  try {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  } catch {
    console.log('::warning::Could not write Fallow job summary; verdict preserved in the audit log.');
  }
}

function logProtected(value) {
  // Disable workflow commands for PR-controlled paths/messages in raw output.
  const token = randomUUID();
  console.log('::stop-commands::' + token);
  try {
    console.log(value);
  } finally {
    console.log('::' + token + '::');
  }
}

function validatedResult(file, status, base, head) {
  let report;
  try { report = JSON.parse(readFileSync(file, 'utf8')); } catch { /* classify incomplete output */ }
  const parsedStatus = /^\d+$/.test(status ?? '') ? Number(status) : 2;
  const result = classifyAudit(report, parsedStatus, base, head);
  if (result.report && !hasUniqueHead(result.report.head_sha, head)) {
    return { label: 'Audit execution error', reason: 'Reported head SHA does not uniquely resolve to the expected commit.', exit: 2 };
  }
  return result;
}

function retainArtifact(result, artifact, base, head) {
  if (!result.report || !artifact) return result;
  try {
    // Only validated, exact-head reports are retained. An existing path is
    // not overwritten, since it might contain stale or untrusted content.
    writeFileSync(artifact, JSON.stringify(artifactReport(result, base, head), null, 2) + '\n', {
      mode: 0o600, flag: 'wx',
    });
    return result;
  } catch {
    return { label: 'Audit execution error', reason: 'Cannot retain validated audit report.', exit: 2 };
  }
}

function logDiagnostics(file) {
  if (!file) return true;
  try {
    const diagnostics = readFileSync(file, 'utf8');
    if (diagnostics) logProtected(diagnostics);
    return true;
  } catch {
    return false;
  }
}

function main() {
  const [file, status, base, head, artifact, diagnostics] = process.argv.slice(2);
  const result = logDiagnostics(diagnostics)
    ? retainArtifact(validatedResult(file, status, base, head), artifact, base, head)
    : { label: 'Audit execution error', reason: 'Cannot read audit diagnostics.', exit: 2 };
  logSummary(summarize(result));
  if (result.report) logProtected(JSON.stringify(result.report, null, 2));
  if (result.exit) console.log('::error::' + result.reason);
  else if (result.label !== 'Clean') console.log('::warning::Fallow ' + result.label + '. Review the audit report.');
  process.exitCode = result.exit;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
