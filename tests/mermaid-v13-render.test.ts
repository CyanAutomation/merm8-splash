// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { renderDiagramSvg, type RenderDiagramOptions } from '../app/components/diagramRenderer'

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

function renderOptions(overrides: Partial<RenderDiagramOptions> = {}): RenderDiagramOptions {
  return {
    code: 'flowchart TD\n  Start[Start] --> Finish[Finish]',
    useBeautifulRenderer: false,
    colorMode: 'light',
    stableId: 'real-v13-preview',
    container: document.createElement('div'),
    nextRenderNumber: () => 1,
    beforeMermaidRender: () => undefined,
    onMermaidRenderStart: () => undefined,
    ...overrides,
  }
}

it.each([
  ['light', '#f9fafb', '#1f2937'],
  ['dark', '#2c2c2e', '#e1e1e1'],
] as const)('renders a valid Mermaid 13 SVG in %s mode with readable labels', async (colorMode, background, textColor) => {
  const result = await renderDiagramSvg(renderOptions({ colorMode }))
  const parsed = new DOMParser().parseFromString(result.svg, 'image/svg+xml')
  const svg = parsed.documentElement

  expect(result.renderId).toBe('mermaid-real-v13-preview-1')
  expect(svg.localName).toBe('svg')
  expect(svg.namespaceURI).toBe(SVG_NAMESPACE)
  expect(svg.textContent).toContain('Start')
  expect(svg.textContent).toContain('Finish')
  expect(result.svg).toContain(background)
  expect(result.svg).toContain(textColor)
})

it('surfaces Mermaid 13 structured syntax diagnostics for invalid input', async () => {
  await expect(renderDiagramSvg(renderOptions({ code: 'flowchart TD\n  Start -->' })))
    .rejects.toMatchObject({
      name: 'MermaidError',
      code: 'SYNTAX',
      line: 2,
      shortMessage: expect.any(String),
    })
})

it('keeps unsafe source content inert under strict security', async () => {
  const result = await renderDiagramSvg(renderOptions({
    code: [
      '%%{init: {"securityLevel": "loose", "htmlLabels": true}}%%',
      'flowchart TD',
      '  Start["<img src=x onerror=alert(1)>"] --> Finish',
      '  click Start "javascript:alert(1)" "unsafe link"',
    ].join('\n'),
  }))

  const parsed = new DOMParser().parseFromString(result.svg, 'image/svg+xml')
  const svg = parsed.documentElement

  expect(svg.namespaceURI).toBe(SVG_NAMESPACE)
  expect(svg.querySelector('script, foreignObject')).toBeNull()
  expect(Array.from(svg.querySelectorAll('*')).flatMap((element) =>
    Array.from(element.attributes).map((attribute) => attribute.name.toLowerCase()),
  ).some((name) => name.startsWith('on'))).toBe(false)
  expect(result.svg).not.toMatch(/javascript:/i)
})

it('enforces the source length limit before Mermaid builds a diagram', async () => {
  await expect(renderDiagramSvg(renderOptions({ code: 'x'.repeat(50_001) })))
    .rejects.toMatchObject({ code: 'LIMIT' })
})
