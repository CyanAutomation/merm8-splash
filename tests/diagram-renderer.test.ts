// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const rendererMocks = vi.hoisted(() => ({
  beautifulRender: vi.fn(),
  mermaidRender: vi.fn(),
}))

vi.mock('beautiful-mermaid', () => ({ renderMermaidSVG: rendererMocks.beautifulRender }))
vi.mock('mermaid', () => ({
  default: {
    render: rendererMocks.mermaidRender,
  },
}))

import { renderDiagramSvg } from '../app/components/diagramRenderer'

const beautifulSvg = '<svg xmlns="http://www.w3.org/2000/svg"><g>beautiful</g></svg>'
const mermaidSvg = '<svg xmlns="http://www.w3.org/2000/svg"><g>standard</g></svg>'

function renderOptions(overrides: Partial<Parameters<typeof renderDiagramSvg>[0]> = {}) {
  return {
    code: 'flowchart TD\nA --> B',
    useBeautifulRenderer: true,
    colorMode: 'light' as const,
    stableId: 'preview-1',
    container: document.createElement('div'),
    nextRenderNumber: vi.fn(() => 1),
    beforeMermaidRender: vi.fn(),
    onMermaidRenderStart: vi.fn(),
    ...overrides,
  }
}

beforeEach(() => {
  rendererMocks.beautifulRender.mockReset().mockReturnValue(beautifulSvg)
  rendererMocks.mermaidRender.mockReset().mockResolvedValue({ svg: mermaidSvg })
})

afterEach(() => {
  vi.restoreAllMocks()
})

it('uses the beautiful renderer for a supported diagram and selected color mode', async () => {
  const result = await renderDiagramSvg(renderOptions())

  expect(result).toEqual({ svg: beautifulSvg })
  expect(rendererMocks.beautifulRender).toHaveBeenCalledWith('flowchart TD\nA --> B', {
    bg: '#ffffff',
    fg: '#1f2937',
    accent: '#0a84ff',
    transparent: true,
  })
})

it('falls back to standard Mermaid when the alternate renderer is disabled or unsupported', async () => {
  const disabled = renderOptions({ useBeautifulRenderer: false })
  const disabledResult = await renderDiagramSvg(disabled)
  expect(disabledResult).toMatchObject({ svg: mermaidSvg, renderId: 'mermaid-preview-1-1' })
  expect(rendererMocks.beautifulRender).not.toHaveBeenCalled()
  expect(disabled.beforeMermaidRender).toHaveBeenCalledOnce()
  expect(disabled.onMermaidRenderStart).toHaveBeenCalledWith('mermaid-preview-1-1')

  rendererMocks.mermaidRender.mockClear()
  const unsupported = renderOptions({ code: 'pie\n  "A": 1' })
  await renderDiagramSvg(unsupported)
  expect(rendererMocks.beautifulRender).not.toHaveBeenCalled()
  expect(rendererMocks.mermaidRender).toHaveBeenCalledOnce()
})

it('falls back to standard Mermaid when beautiful-mermaid throws or returns an error SVG', async () => {
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  rendererMocks.beautifulRender.mockImplementationOnce(() => {
    throw new Error('renderer failed')
  })

  expect(await renderDiagramSvg(renderOptions())).toMatchObject({ svg: mermaidSvg })
  expect(debug).toHaveBeenCalledOnce()

  rendererMocks.beautifulRender.mockReturnValueOnce('<svg>Parse error</svg>')
  expect(await renderDiagramSvg(renderOptions())).toMatchObject({ svg: mermaidSvg })
  expect(rendererMocks.mermaidRender).toHaveBeenCalledTimes(2)
})

it('raises standard Mermaid parse errors after cleaning its fallback output', async () => {
  rendererMocks.mermaidRender.mockResolvedValueOnce({ svg: '<svg>Parse error</svg>' })

  await expect(renderDiagramSvg(renderOptions({ useBeautifulRenderer: false })))
    .rejects.toThrow('Parse error in diagram')
})

it('passes isolated v13 theme, security, and resource config to every standard render', async () => {
  const dark = renderOptions({ useBeautifulRenderer: false, colorMode: 'dark' })
  const light = renderOptions({ useBeautifulRenderer: false, colorMode: 'light' })

  await renderDiagramSvg(dark)
  await renderDiagramSvg(light)

  expect(rendererMocks.mermaidRender).toHaveBeenNthCalledWith(
    1,
    'mermaid-preview-1-1',
    dark.code,
    {
      config: expect.objectContaining({
        startOnLoad: false,
        theme: 'classic-dark',
        darkMode: true,
        securityLevel: 'strict',
        logLevel: 'error',
        limits: { maxSourceLength: 50_000, maxEdges: 500 },
      }),
    },
  )
  expect(rendererMocks.mermaidRender).toHaveBeenNthCalledWith(
    2,
    'mermaid-preview-1-1',
    light.code,
    {
      config: expect.objectContaining({
        startOnLoad: false,
        theme: 'classic',
        darkMode: false,
        securityLevel: 'strict',
        logLevel: 'error',
        limits: { maxSourceLength: 50_000, maxEdges: 500 },
      }),
    },
  )
  expect(rendererMocks.mermaidRender.mock.calls[0]?.[2]).not.toBe(
    rendererMocks.mermaidRender.mock.calls[1]?.[2],
  )
})

it('rejects malformed or unsafe SVG returned by the standard renderer', async () => {
  rendererMocks.mermaidRender.mockResolvedValueOnce({
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  })

  await expect(renderDiagramSvg(renderOptions({ useBeautifulRenderer: false })))
    .rejects.toThrow(/unsafe SVG/i)
})

it('falls back to standard Mermaid when Beautiful Mermaid returns unsafe SVG', async () => {
  rendererMocks.beautifulRender.mockReturnValueOnce(
    '<svg xmlns="http://www.w3.org/2000/svg"><g onclick="alert(1)"></g></svg>',
  )

  await expect(renderDiagramSvg(renderOptions())).resolves.toMatchObject({ svg: mermaidSvg })
  expect(rendererMocks.mermaidRender).toHaveBeenCalledOnce()
})
