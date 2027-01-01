import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  getWorkflowToolPinsBranchName,
  publishWorkflowToolPinsBranch,
  validateWorkflowToolPinsArtifact,
} from '../scripts/publish-workflow-tool-pins-branch.mjs'

const baseManifest = `${JSON.stringify({
  actionlint: { version: '1.7.12', sha256: 'a'.repeat(64) },
  zizmor: { version: '1.30.1', sha256: 'b'.repeat(64) },
}, null, 2)}\n`

const candidateManifest = `${JSON.stringify({
  actionlint: { version: '1.7.12', sha256: 'a'.repeat(64) },
  zizmor: { version: '1.34.0', sha256: 'c'.repeat(64) },
}, null, 2)}\n`

function runGit(root: string, args: string[]) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function digest(contents: string) {
  return createHash('sha256').update(contents).digest('hex')
}

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), 'workflow-tool-branch-'))
  const repoRoot = join(root, 'repo')
  const remoteRoot = join(root, 'remote.git')
  const artifactDirectory = join(root, 'artifact')
  mkdirSync(repoRoot)
  mkdirSync(artifactDirectory)
  runGit(root, ['-c', 'init.defaultBranch=main', 'init', '--bare', remoteRoot])
  runGit(root, ['init', '--initial-branch=main', repoRoot])
  runGit(repoRoot, ['config', 'user.name', 'Workflow Fixture'])
  runGit(repoRoot, ['config', 'user.email', 'workflow-fixture@example.invalid'])
  mkdirSync(join(repoRoot, '.github', 'workflows'), { recursive: true })
  writeFileSync(join(repoRoot, '.github', 'workflow-tool-pins.json'), baseManifest)
  writeFileSync(join(repoRoot, '.github', 'workflows', 'ci.yml'), 'name: fixture\n')
  runGit(repoRoot, ['add', '.github/workflow-tool-pins.json', '.github/workflows/ci.yml'])
  runGit(repoRoot, ['commit', '-m', 'fixture base'])
  const baseSha = runGit(repoRoot, ['rev-parse', 'HEAD'])
  runGit(repoRoot, ['remote', 'add', 'origin', remoteRoot])
  runGit(repoRoot, ['push', '--set-upstream', 'origin', 'main'])

  return { root, repoRoot, remoteRoot, artifactDirectory, baseSha }
}

function writeArtifact(artifactDirectory: string, contents = candidateManifest) {
  writeFileSync(join(artifactDirectory, 'workflow-tool-pins.json'), contents)
  return digest(contents)
}

function publish(fixture: ReturnType<typeof createFixture>, contents = candidateManifest) {
  return publishWorkflowToolPinsBranch({
    repoRoot: fixture.repoRoot,
    artifactDirectory: fixture.artifactDirectory,
    baseSha: fixture.baseSha,
    runSha: fixture.baseSha,
    expectedManifestSha256: writeArtifact(fixture.artifactDirectory, contents),
    repository: 'CyanAutomation/merm8-splash',
  })
}

function withFixture(run: (fixture: ReturnType<typeof createFixture>) => void) {
  const fixture = createFixture()
  try {
    run(fixture)
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
}

function createMainAdvanceCommit(fixture: ReturnType<typeof createFixture>) {
  runGit(fixture.repoRoot, ['switch', '--create', 'fixture-main-advance', fixture.baseSha])
  writeFileSync(join(fixture.repoRoot, 'README.fixture'), 'main moved\n')
  runGit(fixture.repoRoot, ['add', 'README.fixture'])
  runGit(fixture.repoRoot, ['commit', '-m', 'advance fixture main'])
  const movedMainSha = runGit(fixture.repoRoot, ['rev-parse', 'HEAD'])
  runGit(fixture.repoRoot, ['switch', '--detach', fixture.baseSha])
  return movedMainSha
}

function withGitPushHook(
  fixture: ReturnType<typeof createFixture>,
  hook: string,
  environment: Record<string, string>,
  run: () => void,
) {
  const wrapperDirectory = join(fixture.root, 'git-wrapper')
  const wrapperPath = join(wrapperDirectory, 'git')
  const realGitPath = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  mkdirSync(wrapperDirectory)
  writeFileSync(
    wrapperPath,
    `#!/bin/sh\nif [ "$1" = push ]; then\n${hook}\nfi\nexec "$REAL_GIT" "$@"\n`,
  )
  chmodSync(wrapperPath, 0o755)

  const changes = { PATH: `${wrapperDirectory}${delimiter}${process.env.PATH ?? ''}`, REAL_GIT: realGitPath, ...environment }
  const previous = new Map(Object.keys(changes).map((key) => [key, process.env[key]]))
  Object.assign(process.env, changes)
  try {
    run()
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

describe('validated workflow analyzer handoff artifact', () => {
  it('accepts only the exact canonical manifest whose digest matches prepare output', () => {
    withFixture((fixture) => {
      writeArtifact(fixture.artifactDirectory)
      expect(validateWorkflowToolPinsArtifact(fixture.artifactDirectory, digest(candidateManifest)))
        .toEqual({ contents: candidateManifest, sha256: digest(candidateManifest) })

      expect(() => validateWorkflowToolPinsArtifact(fixture.artifactDirectory, '0'.repeat(64)))
        .toThrow(/artifact digest did not match/i)
    })
  })

  it('rejects extra files, malformed JSON, and invalid pin values', () => {
    withFixture((fixture) => {
      const path = join(fixture.artifactDirectory, 'workflow-tool-pins.json')
      writeFileSync(path, candidateManifest)
      writeFileSync(join(fixture.artifactDirectory, 'unexpected.txt'), 'ignored?')
      expect(() => validateWorkflowToolPinsArtifact(fixture.artifactDirectory, digest(candidateManifest)))
        .toThrow(/exactly one workflow-tool-pins.json file/)

      rmSync(join(fixture.artifactDirectory, 'unexpected.txt'))
      writeFileSync(path, '{ bad json')
      expect(() => validateWorkflowToolPinsArtifact(fixture.artifactDirectory, digest('{ bad json')))
        .toThrow(/Invalid workflow tool pin manifest/)

      const invalidManifest = `${JSON.stringify({
        actionlint: { version: 'latest', sha256: 'c'.repeat(64) },
        zizmor: { version: '1.34.0', sha256: 'd'.repeat(64) },
      }, null, 2)}\n`
      writeFileSync(path, invalidManifest)
      expect(() => validateWorkflowToolPinsArtifact(fixture.artifactDirectory, digest(invalidManifest)))
        .toThrow(/Invalid actionlint release/)
    })
  })
})

describe('publishWorkflowToolPinsBranch', () => {
  it('publishes a deterministic branch whose exact diff is one manifest file', () => {
    withFixture((fixture) => {
      const summary = vi.fn()
      const result = publishWorkflowToolPinsBranch({
        repoRoot: fixture.repoRoot,
        artifactDirectory: fixture.artifactDirectory,
        baseSha: fixture.baseSha,
        runSha: fixture.baseSha,
        expectedManifestSha256: writeArtifact(fixture.artifactDirectory),
        repository: 'CyanAutomation/merm8-splash',
        writeSummary: summary,
      })
      const remoteHead = runGit(fixture.repoRoot, [
        'ls-remote', 'origin', `refs/heads/${result.branch}`,
      ]).split('\t')[0]

      expect(result.status).toBe('published')
      const expectedBranch = `automation-workflow-tool-pins-handoff-${fixture.baseSha}-${digest(candidateManifest)}`
      expect(getWorkflowToolPinsBranchName(fixture.baseSha, digest(candidateManifest))).toBe(expectedBranch)
      expect(result.branch).toBe(expectedBranch)
      expect(remoteHead).toBe(result.headSha)
      runGit(fixture.repoRoot, ['fetch', '--no-tags', 'origin', result.branch])
      expect(runGit(fixture.repoRoot, ['rev-parse', 'FETCH_HEAD^'])).toBe(fixture.baseSha)
      expect(runGit(fixture.repoRoot, ['diff-tree', '--no-commit-id', '--name-only', '-r', 'FETCH_HEAD']))
        .toBe('.github/workflow-tool-pins.json')
      expect(runGit(fixture.repoRoot, ['show', 'FETCH_HEAD:.github/workflow-tool-pins.json']))
        .toBe(candidateManifest.trimEnd())
      expect(summary.mock.calls[0][0]).toContain(`Validated base SHA: \`${fixture.baseSha}\``)
      expect(summary.mock.calls[0][0]).toContain(`Head SHA: \`${result.headSha}\``)
      expect(summary.mock.calls[0][0]).toContain('https://github.com/CyanAutomation/merm8-splash/compare/')
      expect(summary.mock.calls[0][0]).toContain('if authorized by Dot')
    })
  })

  it('reports no change without creating a branch when pins match the reviewed base', () => {
    withFixture((fixture) => {
      const result = publish(fixture, baseManifest)
      expect(result.status).toBe('no-change')
      expect(result.branch).toBeUndefined()
      expect(runGit(fixture.repoRoot, ['ls-remote', '--heads', 'origin']))
        .not.toContain('workflow-tool-pins-handoff')
    })
  })

  it('fails before publishing when remote main is stale relative to the reviewed source SHA', () => {
    withFixture((fixture) => {
      writeFileSync(join(fixture.repoRoot, 'README.fixture'), 'main moved\n')
      runGit(fixture.repoRoot, ['add', 'README.fixture'])
      runGit(fixture.repoRoot, ['commit', '-m', 'advance main'])
      runGit(fixture.repoRoot, ['push', 'origin', 'main'])
      runGit(fixture.repoRoot, ['switch', '--detach', fixture.baseSha])

      expect(() => publish(fixture)).toThrow(/main moved since the reviewed source SHA/i)
      expect(runGit(fixture.repoRoot, ['ls-remote', '--heads', 'origin']))
        .not.toContain('workflow-tool-pins-handoff')
    })
  })

  it('rejects an exact existing handoff branch when its reviewed main has moved', () => {
    withFixture((fixture) => {
      const published = publish(fixture)
      const movedMainSha = createMainAdvanceCommit(fixture)
      runGit(fixture.repoRoot, ['push', 'origin', `${movedMainSha}:refs/heads/main`])
      const summary = vi.fn()

      expect(() => publishWorkflowToolPinsBranch({
        repoRoot: fixture.repoRoot,
        artifactDirectory: fixture.artifactDirectory,
        baseSha: fixture.baseSha,
        runSha: fixture.baseSha,
        expectedManifestSha256: writeArtifact(fixture.artifactDirectory),
        repository: 'CyanAutomation/merm8-splash',
        writeSummary: summary,
      })).toThrow(/handoff is stale/i)
      expect(summary).not.toHaveBeenCalled()
      expect(runGit(fixture.repoRoot, [
        'ls-remote', 'origin', `refs/heads/${published.branch}`,
      ]).split('\t')[0]).toBe(published.headSha)
      expect(runGit(fixture.repoRoot, ['ls-remote', 'origin', 'refs/heads/main']).split('\t')[0])
        .toBe(movedMainSha)
    })
  })

  it('rejects a main move after creating the branch and omits a success summary', () => {
    withFixture((fixture) => {
      const movedMainSha = createMainAdvanceCommit(fixture)
      const summary = vi.fn()

      withGitPushHook(
        fixture,
        '"$REAL_GIT" "$@" || exit $?\n"$REAL_GIT" push origin "$MOVED_MAIN_SHA:refs/heads/main"\nexit $?',
        { MOVED_MAIN_SHA: movedMainSha },
        () => {
          expect(() => publishWorkflowToolPinsBranch({
            repoRoot: fixture.repoRoot,
            artifactDirectory: fixture.artifactDirectory,
            baseSha: fixture.baseSha,
            runSha: fixture.baseSha,
            expectedManifestSha256: writeArtifact(fixture.artifactDirectory),
            repository: 'CyanAutomation/merm8-splash',
            writeSummary: summary,
          })).toThrow(/handoff is stale/i)
        },
      )

      expect(summary).not.toHaveBeenCalled()
      const branch = getWorkflowToolPinsBranchName(fixture.baseSha, digest(candidateManifest))
      expect(runGit(fixture.repoRoot, ['ls-remote', 'origin', `refs/heads/${branch}`])).toContain(branch)
      expect(runGit(fixture.repoRoot, ['ls-remote', 'origin', 'refs/heads/main']).split('\t')[0])
        .toBe(movedMainSha)
    })
  })

  it('reports a Git push process terminated by signal instead of treating it as a branch race', () => {
    withFixture((fixture) => {
      withGitPushHook(fixture, 'kill -TERM "$$"', {}, () => {
        expect(() => publish(fixture)).toThrow(/Git push operation failed \(signal: SIGTERM\)/)
        expect(runGit(fixture.repoRoot, ['ls-remote', '--heads', 'origin']))
          .not.toContain('workflow-tool-pins-handoff')
      })
    })
  })

  it('fails when the event source SHA differs from the prepared source SHA', () => {
    withFixture((fixture) => {
      writeArtifact(fixture.artifactDirectory)
      expect(() => publishWorkflowToolPinsBranch({
        repoRoot: fixture.repoRoot,
        artifactDirectory: fixture.artifactDirectory,
        baseSha: fixture.baseSha,
        runSha: 'f'.repeat(40),
        expectedManifestSha256: digest(candidateManifest),
      })).toThrow(/prepared source SHA does not match this workflow run/i)
    })
  })

  it('is idempotent when the deterministic branch already has the exact manifest change', () => {
    withFixture((fixture) => {
      const first = publish(fixture)
      runGit(fixture.repoRoot, ['switch', '--detach', fixture.baseSha])
      const second = publish(fixture)
      expect(second.status).toBe('already-published')
      expect(second.branch).toBe(first.branch)
      expect(second.headSha).toBe(first.headSha)
    })
  })

  it('rejects an existing handoff commit whose manifest blob is executable despite matching bytes', () => {
    withFixture((fixture) => {
      const branch = getWorkflowToolPinsBranchName(fixture.baseSha, digest(candidateManifest))
      runGit(fixture.repoRoot, ['switch', '--create', branch, fixture.baseSha])
      writeFileSync(join(fixture.repoRoot, '.github', 'workflow-tool-pins.json'), candidateManifest)
      runGit(fixture.repoRoot, ['add', '.github/workflow-tool-pins.json'])
      runGit(fixture.repoRoot, ['update-index', '--chmod=+x', '--', '.github/workflow-tool-pins.json'])
      runGit(fixture.repoRoot, ['commit', '-m', 'fixture executable manifest'])
      runGit(fixture.repoRoot, ['push', 'origin', `HEAD:refs/heads/${branch}`])
      const originalHead = runGit(fixture.repoRoot, ['rev-parse', 'HEAD'])
      expect(runGit(fixture.repoRoot, ['show', `${originalHead}:.github/workflow-tool-pins.json`]))
        .toBe(candidateManifest.trimEnd())
      runGit(fixture.repoRoot, ['switch', '--detach', '--force', fixture.baseSha])

      expect(() => publish(fixture)).toThrow(/regular 100644 blob/i)
      expect(runGit(fixture.repoRoot, ['ls-remote', 'origin', `refs/heads/${branch}`]).split('\t')[0])
        .toBe(originalHead)
    })
  })

  it('rejects a newly created handoff commit whose manifest blob is executable', () => {
    withFixture((fixture) => {
      const hookDirectory = join(fixture.root, 'hooks')
      const hookPath = join(hookDirectory, 'pre-commit')
      mkdirSync(hookDirectory)
      writeFileSync(hookPath, '#!/bin/sh\ngit update-index --chmod=+x -- .github/workflow-tool-pins.json\n')
      chmodSync(hookPath, 0o755)
      runGit(fixture.repoRoot, ['config', 'core.hooksPath', hookDirectory])

      expect(() => publish(fixture)).toThrow(/regular 100644 blob/i)
      expect(runGit(fixture.repoRoot, ['ls-tree', 'HEAD', '--', '.github/workflow-tool-pins.json']))
        .toMatch(/^100755 blob /)
      expect(runGit(fixture.repoRoot, ['ls-remote', '--heads', 'origin']))
        .not.toContain('workflow-tool-pins-handoff')
    })
  })

  it('does not fast-forward a branch ref created between lookup and push', () => {
    withFixture((fixture) => {
      const branch = getWorkflowToolPinsBranchName(fixture.baseSha, digest(candidateManifest))

      withGitPushHook(
        fixture,
        '"$REAL_GIT" push origin "$BASE_SHA:refs/heads/$RACE_BRANCH"',
        { BASE_SHA: fixture.baseSha, RACE_BRANCH: branch },
        () => {
          expect(() => publish(fixture))
            .toThrow(/deterministic branch already exists with mismatched content/i)
        },
      )

      expect(runGit(fixture.repoRoot, ['ls-remote', 'origin', `refs/heads/${branch}`]).split('\t')[0])
        .toBe(fixture.baseSha)
    })
  })

  it('fails without replacing a deterministic branch whose content differs', () => {
    withFixture((fixture) => {
      const branch = getWorkflowToolPinsBranchName(fixture.baseSha, digest(candidateManifest))
      runGit(fixture.repoRoot, ['switch', '--create', branch, fixture.baseSha])
      writeFileSync(join(fixture.repoRoot, '.github', 'workflow-tool-pins.json'), baseManifest)
      writeFileSync(join(fixture.repoRoot, 'unexpected.txt'), 'extra content\n')
      runGit(fixture.repoRoot, ['add', '.github/workflow-tool-pins.json', 'unexpected.txt'])
      runGit(fixture.repoRoot, ['commit', '-m', 'mismatched branch fixture'])
      runGit(fixture.repoRoot, ['push', 'origin', `HEAD:refs/heads/${branch}`])
      const originalHead = runGit(fixture.repoRoot, ['rev-parse', 'HEAD'])
      runGit(fixture.repoRoot, ['switch', '--detach', fixture.baseSha])

      expect(() => publish(fixture)).toThrow(/deterministic branch already exists with mismatched content/i)
      expect(runGit(fixture.repoRoot, ['ls-remote', 'origin', `refs/heads/${branch}`]).split('\t')[0])
        .toBe(originalHead)
    })
  })

  it('rejects an artifact digest mismatch before any branch is published', () => {
    withFixture((fixture) => {
      writeArtifact(fixture.artifactDirectory)
      expect(() => publishWorkflowToolPinsBranch({
        repoRoot: fixture.repoRoot,
        artifactDirectory: fixture.artifactDirectory,
        baseSha: fixture.baseSha,
        runSha: fixture.baseSha,
        expectedManifestSha256: 'f'.repeat(64),
      })).toThrow(/artifact digest did not match/i)
      expect(runGit(fixture.repoRoot, ['ls-remote', '--heads', 'origin']))
        .not.toContain('workflow-tool-pins-handoff')
    })
  })
})
