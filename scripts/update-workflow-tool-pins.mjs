import { createHash } from 'node:crypto'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url))
const defaultRepoRoot = path.resolve(scriptDirectory, '..')
const toolNames = ['actionlint', 'zizmor']

export const toolDefinitions = [
  {
    name: 'actionlint',
    repository: 'rhysd/actionlint',
    executable: 'actionlint',
    assetName: (version) => `actionlint_${version}_linux_amd64.tar.gz`,
    validateArgs: ({ workflowPaths }) => workflowPaths,
  },
  {
    name: 'zizmor',
    repository: 'zizmorcore/zizmor',
    executable: 'zizmor',
    assetName: () => 'zizmor-x86_64-unknown-linux-gnu.tar.gz',
    validateArgs: ({ workflowDirectory }) => ['--offline', workflowDirectory],
  },
]

/**
 * @param {{ name: string, validateArgs?: (context: { workflowPaths: string[], workflowDirectory: string }) => string[] }} tool
 * @param {string[]} workflowPaths
 * @param {string} workflowDirectory
 * @returns {string[]}
 */
export function getValidationArguments(tool, workflowPaths, workflowDirectory) {
  if (typeof tool.validateArgs !== 'function') {
    throw new Error(`${tool.name} must define validateArgs`)
  }

  const args = tool.validateArgs({ workflowPaths, workflowDirectory })
  if (!Array.isArray(args) || args.some((argument) => typeof argument !== 'string')) {
    throw new Error(`${tool.name} validateArgs must return an array of strings`)
  }

  return args
}

/**
 * Validate the analyzer pin manifest used by CI and the updater.
 * @param {string} manifest
 * @returns {{ actionlint: { version: string, sha256: string }, zizmor: { version: string, sha256: string } }}
 */
export function parseWorkflowToolPins(manifest) {
  let pins
  try {
    pins = JSON.parse(manifest)
  } catch {
    throw new Error('Invalid workflow tool pin manifest')
  }

  if (
    !pins ||
    typeof pins !== 'object' ||
    Array.isArray(pins) ||
    Object.keys(pins).sort().join(',') !== toolNames.join(',')
  ) {
    throw new Error('Invalid workflow tool pin manifest')
  }

  for (const toolName of toolNames) {
    const pin = pins[toolName]
    if (
      !pin ||
      typeof pin !== 'object' ||
      Array.isArray(pin) ||
      Object.keys(pin).sort().join(',') !== 'sha256,version' ||
      typeof pin.version !== 'string' ||
      !/^\d+\.\d+\.\d+$/.test(pin.version) ||
      typeof pin.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(pin.sha256)
    ) {
      throw new Error(`Invalid ${toolName} release version or SHA-256 digest in workflow tool pin manifest`)
    }
  }

  return pins
}

/**
 * Read and validate the analyzer pin manifest used by CI.
 * @param {string} [root]
 */
export function readWorkflowToolPins(root = defaultRepoRoot) {
  return parseWorkflowToolPins(readFileSync(path.join(root, '.github', 'workflow-tool-pins.json'), 'utf8'))
}

/**
 * Update analyzer release versions and SHA-256 digests in the non-workflow manifest.
 * @param {string} manifest
 * @param {{ actionlint: { version: string, sha256: string }, zizmor: { version: string, sha256: string } }} releases
 * @returns {string}
 */
export function updateWorkflowToolPins(manifest, releases) {
  const updated = parseWorkflowToolPins(manifest)

  for (const toolName of toolNames) {
    const release = releases[toolName]
    if (
      !release ||
      typeof release.version !== 'string' ||
      !/^\d+\.\d+\.\d+$/.test(release.version) ||
      typeof release.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(release.sha256)
    ) {
      throw new Error(`Invalid ${toolName} release version or SHA-256 digest`)
    }

    updated[toolName] = { version: release.version, sha256: release.sha256 }
  }

  return `${JSON.stringify(updated, null, 2)}\n`
}

function getReleaseVersion(tool, release) {
  const tagMatch = typeof release?.tag_name === 'string'
    ? release.tag_name.match(/^v(\d+\.\d+\.\d+)$/)
    : null
  const version = tagMatch?.[1] ?? ''
  if (!version) {
    throw new Error(`${tool.repository} returned an unsupported release tag`)
  }

  return version
}

function getReleaseAssetUrl(tool, release, version) {
  const expectedAsset = tool.assetName(version)
  const asset = Array.isArray(release?.assets)
    ? release.assets.find((candidate) => candidate && candidate.name === expectedAsset)
    : undefined
  if (typeof asset?.browser_download_url !== 'string') {
    throw new Error(`${tool.repository} release ${version} has no ${expectedAsset} asset`)
  }

  const assetUrl = new URL(asset.browser_download_url)
  if (assetUrl.protocol !== 'https:' || assetUrl.hostname !== 'github.com') {
    throw new Error(`${tool.repository} returned an untrusted release asset URL`)
  }

  return { assetUrl, expectedAsset }
}

function isTrustedReleaseRedirect(url) {
  return url.protocol === 'https:' && (
    url.hostname === 'github.com'
    || url.hostname.endsWith('.github.com')
    || url.hostname.endsWith('.githubusercontent.com')
  )
}

async function downloadReleaseArchive(assetUrl, expectedAsset, fetchImpl) {
  const assetResponse = await fetchImpl(assetUrl, {
    headers: { 'user-agent': 'merm8-splash-workflow-tool-updater' },
    redirect: 'follow',
    signal: AbortSignal.timeout(120_000),
  })
  const finalAssetUrl = new URL(assetResponse.url)
  if (!assetResponse.ok || !isTrustedReleaseRedirect(finalAssetUrl)) {
    throw new Error(`Could not download ${expectedAsset}: HTTP ${assetResponse.status}`)
  }

  const archive = Buffer.from(await assetResponse.arrayBuffer())
  if (archive.length === 0 || archive.length > 100 * 1024 * 1024) {
    throw new Error(`${expectedAsset} was empty or exceeded the 100 MiB size limit`)
  }

  return archive
}

/**
 * @param {(typeof toolDefinitions)[number]} tool
 * @param {{ fetchImpl?: typeof fetch, githubToken?: string }} [options]
 */
export async function fetchLatestToolRelease(
  tool,
  { fetchImpl = fetch, githubToken = process.env.GITHUB_TOKEN } = {},
) {
  const apiHeaders = {
    accept: 'application/vnd.github+json',
    'user-agent': 'merm8-splash-workflow-tool-updater',
  }
  if (githubToken) {
    apiHeaders.authorization = `Bearer ${githubToken}`
  }

  const apiResponse = await fetchImpl(`https://api.github.com/repos/${tool.repository}/releases/latest`, {
    headers: apiHeaders,
    signal: AbortSignal.timeout(30_000),
  })

  if (!apiResponse.ok) {
    throw new Error(`Could not read ${tool.repository} latest release: HTTP ${apiResponse.status}`)
  }

  const release = await apiResponse.json()
  const version = getReleaseVersion(tool, release)
  const { assetUrl, expectedAsset } = getReleaseAssetUrl(tool, release, version)
  const archive = await downloadReleaseArchive(assetUrl, expectedAsset, fetchImpl)

  return {
    version,
    sha256: createHash('sha256').update(archive).digest('hex'),
    archive,
  }
}

function workflowFiles(root = defaultRepoRoot) {
  return readdirSync(path.join(root, '.github', 'workflows'))
    .filter((filename) => /\.ya?ml$/i.test(filename))
    .map((filename) => path.join('.github', 'workflows', filename))
}

/**
 * @param {Array<{ tool: (typeof toolDefinitions)[number], archive: Buffer }>} releases
 * @param {string} [root]
 */
function validateWorkflowsWithReleases(releases, root = defaultRepoRoot) {
  const tempDirectory = mkdtempSync(path.join(tmpdir(), 'workflow-tool-update-'))

  try {
    const workflowPaths = workflowFiles(root)
    const workflowDirectory = path.join(root, '.github', 'workflows')
    for (const release of releases) {
      const { tool } = release
      const archivePath = path.join(tempDirectory, `${tool.executable}.tar.gz`)
      const extractDirectory = path.join(tempDirectory, tool.executable)
      writeFileSync(archivePath, release.archive)
      mkdirSync(extractDirectory)
      execFileSync('tar', ['-xzf', archivePath, '-C', extractDirectory], { stdio: 'inherit' })

      const executablePath = path.join(extractDirectory, tool.executable)
      const validationArgs = getValidationArguments(tool, workflowPaths, workflowDirectory)
      const childEnvironment = { ...process.env }
      delete childEnvironment.GITHUB_TOKEN
      execFileSync(executablePath, validationArgs, {
        cwd: root,
        env: childEnvironment,
        stdio: 'inherit',
      })
    }
  } finally {
    rmSync(tempDirectory, { recursive: true, force: true })
  }
}

function writeGitHubOutput(output) {
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, output)
  } else {
    process.stdout.write(output)
  }
}

function writeGitHubSummary(summary) {
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
  }
}

/**
 * Fetch and validate candidate releases, then update only the non-workflow pin manifest.
 * @param {{ repoRoot?: string, fetchRelease?: typeof fetchLatestToolRelease, validate?: typeof validateWorkflowsWithReleases, writeOutput?: (output: string) => void, writeSummary?: (summary: string) => void }} [options]
 */
export async function updateWorkflowToolPinsFromReleases({
  repoRoot: root = defaultRepoRoot,
  fetchRelease = fetchLatestToolRelease,
  validate = validateWorkflowsWithReleases,
  writeOutput = writeGitHubOutput,
  writeSummary = writeGitHubSummary,
} = {}) {
  const latestReleases = await Promise.all(toolDefinitions.map((tool) => fetchRelease(tool)))
  const releaseMap = Object.fromEntries(
    toolDefinitions.map((tool, index) => [
      tool.name,
      { version: latestReleases[index].version, sha256: latestReleases[index].sha256 },
    ]),
  )

  const currentManifest = readFileSync(path.join(root, '.github', 'workflow-tool-pins.json'), 'utf8')
  const updatedManifest = updateWorkflowToolPins(currentManifest, releaseMap)
  const changed = updatedManifest !== currentManifest

  if (changed) {
    validate(
      toolDefinitions.map((tool, index) => ({
        tool,
        archive: latestReleases[index].archive,
      })),
      root,
    )
    writeFileSync(path.join(root, '.github', 'workflow-tool-pins.json'), updatedManifest)
  }

  const output = `changed=${changed}\n`
  writeOutput(output)

  writeSummary(
    [
      '## Workflow analyzer pins',
      '',
      '| Tool | Version | SHA-256 |',
      '|---|---|---|',
      ...toolDefinitions.map((tool, index) => {
        const release = latestReleases[index]
        return `| ${tool.name} | ${release.version} | \`${release.sha256}\` |`
      }),
      '',
      changed
        ? 'The updated pins passed actionlint and zizmor before the manifest-only branch handoff.'
        : 'Both analyzer pins are current.',
      '',
    ].join('\n'),
  )

  return { changed, manifest: updatedManifest }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, toolName] = process.argv.slice(2)
  if (mode === '--print') {
    try {
      const tool = toolDefinitions.find((definition) => definition.name === toolName)
      if (!tool || process.argv.length !== 4) {
        throw new Error('Usage: node scripts/update-workflow-tool-pins.mjs --print <actionlint|zizmor>')
      }
      const pin = readWorkflowToolPins()[tool.name]
      process.stdout.write(`${pin.version} ${pin.sha256}\n`)
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
      process.exitCode = 1
    }
  } else {
    updateWorkflowToolPinsFromReleases().catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
      process.exitCode = 1
    })
  }
}
