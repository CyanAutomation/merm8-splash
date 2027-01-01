import { describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  fetchLatestToolRelease,
  getValidationArguments,
  parseWorkflowToolPins,
  readWorkflowToolPins,
  toolDefinitions,
  updateWorkflowToolPins,
  updateWorkflowToolPinsFromReleases,
} from '../scripts/update-workflow-tool-pins.mjs'

const manifest = `${JSON.stringify({
  actionlint: { version: '1.7.12', sha256: 'a'.repeat(64) },
  zizmor: { version: '1.30.1', sha256: 'b'.repeat(64) },
}, null, 2)}\n`

const updatedReleases = {
  actionlint: { version: '1.8.0', sha256: 'c'.repeat(64) },
  zizmor: { version: '1.31.0', sha256: 'd'.repeat(64) },
}

function createTemporaryProject() {
  const root = mkdtempSync(join(tmpdir(), 'workflow-tool-pins-'))
  const workflows = join(root, '.github', 'workflows')
  mkdirSync(workflows, { recursive: true })
  writeFileSync(join(root, '.github', 'workflow-tool-pins.json'), manifest)
  writeFileSync(join(workflows, 'ci.yml'), 'ci workflow fixture\n')
  writeFileSync(join(workflows, 'update-workflow-tools.yml'), 'updater workflow fixture\n')
  return root
}

describe('updateWorkflowToolPins', () => {
  it('updates each analyzer version and checksum together in a stable manifest', () => {
    const updated = updateWorkflowToolPins(manifest, updatedReleases)

    expect(parseWorkflowToolPins(updated)).toEqual(updatedReleases)
    expect(updated.endsWith('\n')).toBe(true)
  })

  it('leaves the manifest byte-for-byte unchanged when versions and checksums match', () => {
    expect(updateWorkflowToolPins(manifest, parseWorkflowToolPins(manifest))).toBe(manifest)
  })

  it('rejects invalid versions, digests, malformed manifests, and missing pin declarations', () => {
    expect(() => updateWorkflowToolPins(manifest, {
      actionlint: { version: 'latest', sha256: 'c'.repeat(64) },
      zizmor: { version: '1.31.0', sha256: 'd'.repeat(64) },
    })).toThrow(/Invalid actionlint release/)

    expect(() => updateWorkflowToolPins(manifest, {
      actionlint: { version: '1.8.0', sha256: 'not-a-sha256' },
      zizmor: { version: '1.31.0', sha256: 'd'.repeat(64) },
    })).toThrow(/Invalid actionlint release/)

    expect(() => updateWorkflowToolPins(manifest, {
      actionlint: { version: '1.8.0', sha256: 'c'.repeat(64) },
    })).toThrow(/Invalid zizmor release/)

    expect(() => parseWorkflowToolPins('{ malformed json')).toThrow(/Invalid workflow tool pin manifest/)
    expect(() => parseWorkflowToolPins(JSON.stringify({
      actionlint: { version: '1.8.0', sha256: 'c'.repeat(64) },
      zizmor: { version: '1.31.0', sha256: 'd'.repeat(64) },
      extra: { version: '1.0.0', sha256: 'e'.repeat(64) },
    }))).toThrow(/Invalid workflow tool pin manifest/)

    expect(() => parseWorkflowToolPins(JSON.stringify({
      actionlint: { version: 'latest', sha256: 'c'.repeat(64) },
      zizmor: { version: '1.31.0', sha256: 'd'.repeat(64) },
    }))).toThrow(/Invalid actionlint release/)
    expect(() => parseWorkflowToolPins(JSON.stringify({
      actionlint: { version: '1.8.0', sha256: 'C'.repeat(64) },
      zizmor: { version: '1.31.0', sha256: 'd'.repeat(64) },
    }))).toThrow(/Invalid actionlint release/)
  })
})

describe('updateWorkflowToolPinsFromReleases', () => {
  it('does not write a manifest when either analyzer rejects the workflows', async () => {
    const root = createTemporaryProject()
    const manifestPath = join(root, '.github', 'workflow-tool-pins.json')
    const validate = vi.fn(() => {
      throw new Error('zizmor exited with status 1')
    })
    const writeOutput = vi.fn()

    try {
      await expect(updateWorkflowToolPinsFromReleases({
        repoRoot: root,
        fetchRelease: async (tool) => ({
          ...updatedReleases[tool.name],
          archive: Buffer.from(`${tool.name} archive`),
        }),
        validate,
        writeOutput,
        writeSummary: vi.fn(),
      })).rejects.toThrow('zizmor exited with status 1')

      expect(validate).toHaveBeenCalledOnce()
      expect(readFileSync(manifestPath, 'utf8')).toBe(manifest)
      expect(writeOutput).not.toHaveBeenCalled()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('changes only the pin manifest after successful read-only validation', async () => {
    const root = createTemporaryProject()
    const manifestPath = join(root, '.github', 'workflow-tool-pins.json')
    const ciPath = join(root, '.github', 'workflows', 'ci.yml')
    const updaterPath = join(root, '.github', 'workflows', 'update-workflow-tools.yml')
    const ciBefore = readFileSync(ciPath, 'utf8')
    const updaterBefore = readFileSync(updaterPath, 'utf8')
    const validate = vi.fn()
    const output = vi.fn()

    try {
      await updateWorkflowToolPinsFromReleases({
        repoRoot: root,
        fetchRelease: async (tool) => ({
          ...updatedReleases[tool.name],
          archive: Buffer.from(`${tool.name} archive`),
        }),
        validate,
        writeOutput: output,
        writeSummary: vi.fn(),
      })

      expect(validate).toHaveBeenCalledOnce()
      expect(readFileSync(manifestPath, 'utf8')).toBe(updateWorkflowToolPins(manifest, updatedReleases))
      expect(readFileSync(ciPath, 'utf8')).toBe(ciBefore)
      expect(readFileSync(updaterPath, 'utf8')).toBe(updaterBefore)
      expect(output).toHaveBeenCalledWith('changed=true\n')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('reports deterministic no-change without invoking analyzers', async () => {
    const root = createTemporaryProject()
    const validate = vi.fn()
    const output = vi.fn()

    try {
      await updateWorkflowToolPinsFromReleases({
        repoRoot: root,
        fetchRelease: async (tool) => ({
          ...parseWorkflowToolPins(manifest)[tool.name],
          archive: Buffer.from(`${tool.name} archive`),
        }),
        validate,
        writeOutput: output,
        writeSummary: vi.fn(),
      })

      expect(validate).not.toHaveBeenCalled()
      expect(output).toHaveBeenCalledWith('changed=false\n')
      expect(readFileSync(join(root, '.github', 'workflow-tool-pins.json'), 'utf8')).toBe(manifest)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('uses the default repository root when no repoRoot override is supplied', async () => {
    const currentPins = readWorkflowToolPins()
    const validate = vi.fn()
    const output = vi.fn()

    await updateWorkflowToolPinsFromReleases({
      fetchRelease: async (tool) => ({
        ...currentPins[tool.name],
        archive: Buffer.from(`${tool.name} archive`),
      }),
      validate,
      writeOutput: output,
      writeSummary: vi.fn(),
    })

    expect(validate).not.toHaveBeenCalled()
    expect(output).toHaveBeenCalledWith('changed=false\n')
  })
})

describe('analyzer workflow validation commands', () => {
  it('gets each analyzer command from its tool definition', () => {
    const workflowPaths = ['.github/workflows/ci.yml', '.github/workflows/main.yaml']
    const workflowDirectory = '/workspace/.github/workflows'

    expect(getValidationArguments(toolDefinitions[0], workflowPaths, workflowDirectory))
      .toEqual(workflowPaths)
    expect(getValidationArguments(toolDefinitions[1], workflowPaths, workflowDirectory))
      .toEqual(['--offline', workflowDirectory])
  })

  it('rejects tool definitions without explicit validation arguments', () => {
    expect(() => getValidationArguments(
      { name: 'future-tool', executable: 'future-tool' },
      [],
      '/workspace/.github/workflows',
    )).toThrow(/future-tool must define validateArgs/)
  })
})

describe('fetchLatestToolRelease', () => {
  const tool = toolDefinitions[0]
  const archive = Buffer.from('trusted archive')
  const assetUrl = 'https://github.com/rhysd/actionlint/releases/download/v1.8.0/actionlint.tar.gz'

  function createFetch({ release, download = {} }) {
    return vi.fn(async (input, init) => {
      if (String(input).includes('/releases/latest')) {
        return {
          ok: true,
          status: 200,
          json: async () => release,
        }
      }

      return {
        ok: true,
        status: 200,
        url: 'https://objects.githubusercontent.com/rhysd/actionlint/archive.tar.gz',
        arrayBuffer: async () => archive,
        ...download,
      }
    })
  }

  function releasePayload(overrides = {}) {
    return {
      tag_name: 'v1.8.0',
      assets: [{ name: tool.assetName('1.8.0'), browser_download_url: assetUrl }],
      ...overrides,
    }
  }

  it('downloads the expected release from GitHub and returns its digest', async () => {
    const fetchImpl = createFetch({ release: releasePayload() })
    const result = await fetchLatestToolRelease(tool, { fetchImpl, githubToken: 'token' })

    expect(result.version).toBe('1.8.0')
    expect(result.archive).toEqual(archive)
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(fetchImpl.mock.calls[0][1].headers.authorization).toBe('Bearer token')
    expect(fetchImpl.mock.calls[1][1].redirect).toBe('follow')
  })

  it('rejects failed release lookups and unsupported tags before downloading', async () => {
    const failedLookup = vi.fn(async () => ({ ok: false, status: 503 }))
    await expect(fetchLatestToolRelease(tool, { fetchImpl: failedLookup }))
      .rejects.toThrow('Could not read rhysd/actionlint latest release: HTTP 503')
    expect(failedLookup).toHaveBeenCalledOnce()

    const unsupportedTag = createFetch({ release: releasePayload({ tag_name: 'latest' }) })
    await expect(fetchLatestToolRelease(tool, { fetchImpl: unsupportedTag }))
      .rejects.toThrow('rhysd/actionlint returned an unsupported release tag')
    expect(unsupportedTag).toHaveBeenCalledOnce()
  })

  it('rejects missing or untrusted release assets before download', async () => {
    const missingAsset = createFetch({ release: releasePayload({ assets: [] }) })
    await expect(fetchLatestToolRelease(tool, { fetchImpl: missingAsset }))
      .rejects.toThrow('rhysd/actionlint release 1.8.0 has no actionlint_1.8.0_linux_amd64.tar.gz asset')
    expect(missingAsset).toHaveBeenCalledOnce()

    const untrustedAsset = createFetch({
      release: releasePayload({ assets: [{ name: tool.assetName('1.8.0'), browser_download_url: 'http://example.com/tool' }] }),
    })
    await expect(fetchLatestToolRelease(tool, { fetchImpl: untrustedAsset }))
      .rejects.toThrow('rhysd/actionlint returned an untrusted release asset URL')
    expect(untrustedAsset).toHaveBeenCalledOnce()
  })

  it('rejects failed redirects and empty archives', async () => {
    const untrustedFinalUrl = createFetch({
      release: releasePayload(),
      download: { url: 'https://evil.example/tool.tar.gz' },
    })
    await expect(fetchLatestToolRelease(tool, { fetchImpl: untrustedFinalUrl }))
      .rejects.toThrow('Could not download actionlint_1.8.0_linux_amd64.tar.gz: HTTP 200')

    const emptyArchive = createFetch({ release: releasePayload(), download: { arrayBuffer: async () => Buffer.alloc(0) } })
    await expect(fetchLatestToolRelease(tool, { fetchImpl: emptyArchive }))
      .rejects.toThrow('actionlint_1.8.0_linux_amd64.tar.gz was empty or exceeded the 100 MiB size limit')
  })
})
