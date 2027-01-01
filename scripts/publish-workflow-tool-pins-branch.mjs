import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseWorkflowToolPins } from './update-workflow-tool-pins.mjs'

const defaultRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifestPath = '.github/workflow-tool-pins.json'
const manifestFilename = 'workflow-tool-pins.json'
const branchPrefix = 'automation-workflow-tool-pins-handoff'
const shaPattern = /^[a-f0-9]{40}$/
const digestPattern = /^[a-f0-9]{64}$/

/**
 * @param {string} baseSha
 * @param {string} manifestSha256
 */
export function getWorkflowToolPinsBranchName(baseSha, manifestSha256) {
  if (!shaPattern.test(baseSha)) {
    throw new Error('Invalid reviewed source SHA')
  }
  if (!digestPattern.test(manifestSha256)) {
    throw new Error('Invalid candidate manifest SHA-256 digest')
  }

  return `${branchPrefix}-${baseSha}-${manifestSha256}`
}

/**
 * @param {string} artifactDirectory
 * @param {string} expectedSha256
 */
export function validateWorkflowToolPinsArtifact(artifactDirectory, expectedSha256) {
  if (!digestPattern.test(expectedSha256)) {
    throw new Error('Invalid expected workflow tool pin manifest SHA-256 digest')
  }

  const files = readdirSync(artifactDirectory, { withFileTypes: true })
  if (files.length !== 1 || files[0].name !== manifestFilename || !files[0].isFile()) {
    throw new Error(`Artifact must contain exactly one ${manifestFilename} file`)
  }

  const artifactPath = path.join(artifactDirectory, manifestFilename)
  if (!statSync(artifactPath).isFile()) {
    throw new Error(`Artifact ${manifestFilename} must be a regular file`)
  }

  const contents = readFileSync(artifactPath, 'utf8')
  const pins = parseWorkflowToolPins(contents)
  if (`${JSON.stringify(pins, null, 2)}\n` !== contents) {
    throw new Error('Artifact workflow tool pin manifest is not in canonical format')
  }

  const sha256 = createHash('sha256').update(contents).digest('hex')
  if (sha256 !== expectedSha256) {
    throw new Error('Artifact digest did not match the validated manifest digest from prepare')
  }

  return { contents, sha256 }
}

/**
 * @param {string} repoRoot
 * @param {string[]} args
 */
function runGit(repoRoot, args) {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  } catch {
    throw new Error(`Git ${args[0]} operation failed`)
  }
}

/**
 * @param {string} repoRoot
 * @param {string[]} args
 */
function runGitForContents(repoRoot, args) {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch {
    throw new Error(`Git ${args[0]} operation failed`)
  }
}

/**
 * @param {string} repoRoot
 * @param {string[]} args
 */
function tryGit(repoRoot, args) {
  const result = spawnSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (result.status === null) {
    throw new Error(`Git ${args[0]} operation failed (signal: ${result.signal ?? 'unknown'})`)
  }
  return result.status === 0
}

/**
 * @param {string} repoRoot
 * @param {string} ref
 */
function readRemoteBranchSha(repoRoot, ref) {
  const output = runGit(repoRoot, ['ls-remote', '--heads', 'origin', ref])
  if (!output) return null

  const rows = output.split('\n')
  if (rows.length !== 1) {
    throw new Error(`Remote ref ${ref} returned an ambiguous result`)
  }

  const [sha, returnedRef] = rows[0].split('\t')
  if (!shaPattern.test(sha) || returnedRef !== ref) {
    throw new Error(`Remote ref ${ref} returned an invalid SHA`)
  }

  return sha
}

/**
 * @param {string} repoRoot
 * @param {string} ref
 */
function localRefExists(repoRoot, ref) {
  const result = spawnSync('git', ['show-ref', '--verify', '--quiet', ref], {
    cwd: repoRoot,
    stdio: 'ignore',
  })
  if (result.status === 0) return true
  if (result.status === 1) return false
  throw new Error('Could not inspect local Git refs')
}

/**
 * @param {string} repoRoot
 * @param {string} commitSha
 */
function readRegularManifestContents(repoRoot, commitSha) {
  const entry = runGit(repoRoot, ['ls-tree', commitSha, '--', manifestPath])
  const [metadata, returnedPath] = entry.split('\t')
  const [mode, type, blobSha] = metadata?.split(' ') ?? []
  if (mode !== '100644' || type !== 'blob' || !shaPattern.test(blobSha) || returnedPath !== manifestPath) {
    throw new Error('Workflow tool pin manifest must be a regular 100644 blob')
  }

  return runGitForContents(repoRoot, ['show', `${commitSha}:${manifestPath}`])
}

/**
 * @param {string} repoRoot
 * @param {string} branch
 * @param {string} expectedRemoteSha
 * @param {string} baseSha
 * @param {string} expectedContents
 */
function validateExistingBranch(repoRoot, branch, expectedRemoteSha, baseSha, expectedContents) {
  runGit(repoRoot, ['fetch', '--no-tags', '--depth=2', 'origin', `refs/heads/${branch}`])
  const fetchedSha = runGit(repoRoot, ['rev-parse', 'FETCH_HEAD'])
  if (fetchedSha !== expectedRemoteSha) {
    throw new Error('Deterministic branch changed while it was being validated')
  }

  const commitAndParents = runGit(repoRoot, ['rev-list', '--parents', '-n', '1', fetchedSha])
    .split(/\s+/)
  const changedPaths = runGit(repoRoot, ['diff-tree', '--no-commit-id', '--name-only', '-r', fetchedSha])
  const remoteContents = readRegularManifestContents(repoRoot, fetchedSha)
  if (
    commitAndParents.length !== 2 ||
    commitAndParents[1] !== baseSha ||
    changedPaths !== manifestPath ||
    remoteContents !== expectedContents
  ) {
    throw new Error('Deterministic branch already exists with mismatched content')
  }

  return fetchedSha
}

/**
 * @param {string} repoRoot
 * @param {string} baseSha
 */
function assertRemoteMainMatchesBase(repoRoot, baseSha) {
  const mainSha = readRemoteBranchSha(repoRoot, 'refs/heads/main')
  if (mainSha !== baseSha) {
    throw new Error(
      `Main moved since the reviewed source SHA (expected ${baseSha}, found ${mainSha ?? 'missing'}); handoff is stale and must not be reviewed`,
    )
  }
}

/**
 * @param {string} repoRoot
 * @param {string} baseSha
 */
function assertCheckedOutBase(repoRoot, baseSha) {
  const checkedOutSha = runGit(repoRoot, ['rev-parse', 'HEAD'])
  if (checkedOutSha !== baseSha) {
    throw new Error('Checked out source SHA does not match the reviewed source SHA')
  }
}

/**
 * @param {{ status: string, baseSha: string, manifestSha256: string, branch?: string, headSha?: string, compareUrl?: string }} result
 */
function formatSummary(result) {
  const lines = [
    '## Analyzer branch handoff',
    '',
    `Status: ${result.status}`,
    `Validated base SHA: \`${result.baseSha}\``,
    `Candidate manifest SHA-256: \`${result.manifestSha256}\``,
  ]

  if (result.branch) lines.push(`Branch: \`${result.branch}\``)
  if (result.headSha) lines.push(`Head SHA: \`${result.headSha}\``)
  if (result.compareUrl) {
    lines.push('', `[Compare and open a PR if authorized by Dot](${result.compareUrl})`)
  } else if (result.status === 'no-change') {
    lines.push('', 'No analyzer pin changes; no branch was created.')
  }

  lines.push('')
  return lines.join('\n')
}

function writeGitHubSummary(summary) {
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
  }
}

/**
 * @param {{ repoRoot: string, status: string, baseSha: string, manifestSha256: string, branch: string, headSha: string, repository?: string, writeSummary: (summary: string) => void }} options
 */
function finishBranchResult({ repoRoot, status, baseSha, manifestSha256, branch, headSha, repository, writeSummary }) {
  const compareUrl = repository
    ? `https://github.com/${repository}/compare/${baseSha}...${branch}`
    : undefined
  const result = { status, baseSha, manifestSha256, branch, headSha, compareUrl }
  assertRemoteMainMatchesBase(repoRoot, baseSha)
  writeSummary(formatSummary(result))
  return result
}

/**
 * @param {string} repoRoot
 * @param {string} branch
 * @param {string} baseSha
 * @param {string} contents
 */
function createManifestCommit(repoRoot, branch, baseSha, contents) {
  runGit(repoRoot, ['switch', '--create', branch, baseSha])
  writeFileSync(path.join(repoRoot, manifestPath), contents)
  runGit(repoRoot, ['add', '--', manifestPath])

  if (runGit(repoRoot, ['diff', '--cached', '--name-only']) !== manifestPath) {
    throw new Error('Staged analyzer handoff must contain only the pin manifest')
  }
  if (runGit(repoRoot, ['diff', '--name-only'])) {
    throw new Error('Analyzer handoff contains unstaged changes')
  }

  try {
    execFileSync('git', [
      '-c', 'user.name=github-actions[bot]',
      '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
      'commit', '-m', 'chore: hand off validated workflow analyzer pins',
    ], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch {
    throw new Error('Could not create the analyzer handoff commit')
  }

  const headSha = runGit(repoRoot, ['rev-parse', 'HEAD'])
  const parentSha = runGit(repoRoot, ['rev-parse', 'HEAD^'])
  const changedPaths = runGit(repoRoot, ['diff-tree', '--no-commit-id', '--name-only', '-r', headSha])
  const committedContents = readRegularManifestContents(repoRoot, headSha)
  if (parentSha !== baseSha || changedPaths !== manifestPath || committedContents !== contents) {
    throw new Error('Created handoff commit did not match the validated manifest-only change')
  }

  return headSha
}

/**
 * @param {string} repoRoot
 * @param {string} branch
 * @param {string} baseSha
 * @param {string} contents
 * @param {string} headSha
 */
function publishOrRecognizeBranch(repoRoot, branch, baseSha, contents, headSha) {
  const existingSha = readRemoteBranchSha(repoRoot, `refs/heads/${branch}`)
  if (existingSha) {
    return {
      status: 'already-published',
      headSha: validateExistingBranch(repoRoot, branch, existingSha, baseSha, contents),
    }
  }

  assertRemoteMainMatchesBase(repoRoot, baseSha)
  // An empty force-with-lease expectation requires this destination ref to be absent.
  // It permits creation only; any concurrent ref, even a fast-forwardable one, is rejected.
  const pushed = tryGit(repoRoot, [
    'push', '--porcelain', `--force-with-lease=refs/heads/${branch}:`, 'origin', `HEAD:refs/heads/${branch}`,
  ])
  if (!pushed) {
    const racedSha = readRemoteBranchSha(repoRoot, `refs/heads/${branch}`)
    if (!racedSha) {
      throw new Error('Could not publish the analyzer handoff branch')
    }
    return {
      status: 'already-published',
      headSha: validateExistingBranch(repoRoot, branch, racedSha, baseSha, contents),
    }
  }

  const publishedSha = readRemoteBranchSha(repoRoot, `refs/heads/${branch}`)
  if (publishedSha !== headSha) {
    throw new Error('Published analyzer handoff branch did not match the validated commit')
  }
  validateExistingBranch(repoRoot, branch, publishedSha, baseSha, contents)

  return { status: 'published', headSha }
}

/**
 * Validate an artifact created by the read-only prepare job, then publish one
 * manifest-only commit under a deterministic branch with an absent-ref lease.
 * @param {{ repoRoot?: string, artifactDirectory: string, baseSha: string, runSha: string, expectedManifestSha256: string, repository?: string, writeSummary?: (summary: string) => void }} options
 */
export function publishWorkflowToolPinsBranch({
  repoRoot = defaultRepoRoot,
  artifactDirectory,
  baseSha,
  runSha,
  expectedManifestSha256,
  repository = process.env.GITHUB_REPOSITORY,
  writeSummary = writeGitHubSummary,
}) {
  if (!shaPattern.test(baseSha) || !shaPattern.test(runSha)) {
    throw new Error('Invalid prepared or workflow source SHA')
  }
  if (baseSha !== runSha) {
    throw new Error('Prepared source SHA does not match this workflow run')
  }

  assertCheckedOutBase(repoRoot, baseSha)

  const artifact = validateWorkflowToolPinsArtifact(artifactDirectory, expectedManifestSha256)
  const branch = getWorkflowToolPinsBranchName(baseSha, artifact.sha256)
  assertRemoteMainMatchesBase(repoRoot, baseSha)
  const remoteHead = readRemoteBranchSha(repoRoot, `refs/heads/${branch}`)

  if (remoteHead) {
    const headSha = validateExistingBranch(repoRoot, branch, remoteHead, baseSha, artifact.contents)
    return finishBranchResult({
      repoRoot,
      status: 'already-published',
      baseSha,
      manifestSha256: artifact.sha256,
      branch,
      headSha,
      repository,
      writeSummary,
    })
  }

  assertRemoteMainMatchesBase(repoRoot, baseSha)
  const baseContents = runGitForContents(repoRoot, ['show', `${baseSha}:${manifestPath}`])
  if (baseContents === artifact.contents) {
    const result = { status: 'no-change', baseSha, manifestSha256: artifact.sha256 }
    assertRemoteMainMatchesBase(repoRoot, baseSha)
    writeSummary(formatSummary(result))
    return result
  }

  if (runGit(repoRoot, ['status', '--porcelain', '--untracked-files=all'])) {
    throw new Error('Checkout must be clean before publishing the analyzer handoff')
  }
  if (localRefExists(repoRoot, `refs/heads/${branch}`)) {
    throw new Error('Deterministic local branch exists without a matching remote branch')
  }

  assertRemoteMainMatchesBase(repoRoot, baseSha)

  const headSha = createManifestCommit(repoRoot, branch, baseSha, artifact.contents)

  assertRemoteMainMatchesBase(repoRoot, baseSha)
  const published = publishOrRecognizeBranch(repoRoot, branch, baseSha, artifact.contents, headSha)
  return finishBranchResult({
    repoRoot,
    status: published.status,
    baseSha,
    manifestSha256: artifact.sha256,
    branch,
    headSha: published.headSha,
    repository,
    writeSummary,
  })
}

function writeFailureSummary(message) {
  writeGitHubSummary(`## Analyzer branch handoff failed\n\n${message}\n`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = publishWorkflowToolPinsBranch({
      artifactDirectory: process.env.ARTIFACT_DIRECTORY,
      baseSha: process.env.BASE_SHA,
      runSha: process.env.RUN_SHA,
      expectedManifestSha256: process.env.MANIFEST_SHA256,
    })
    process.stdout.write(`status=${result.status}\n`)
    if (result.branch) process.stdout.write(`branch=${result.branch}\n`)
    if (result.headSha) process.stdout.write(`head=${result.headSha}\n`)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Analyzer handoff failed'
    process.stderr.write(`${message}\n`)
    writeFailureSummary(message)
    process.exitCode = 1
  }
}
