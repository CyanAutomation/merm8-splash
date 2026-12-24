// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { createSafeMermaidSvgElement, validateMermaidSvg } from '../app/components/diagramSvg'

const svgNamespace = 'http://www.w3.org/2000/svg'

it('parses valid SVG into an owned SVG element without an HTML sink', () => {
  const ownerDocument = document.implementation.createHTMLDocument('preview')
  const svg = createSafeMermaidSvgElement(
    `<svg xmlns="${svgNamespace}" viewBox="0 0 10 10"><title>Preview</title><path d="M0 0h10v10z" /></svg>`,
    ownerDocument,
  )

  expect(svg.ownerDocument).toBe(ownerDocument)
  expect(svg.namespaceURI).toBe(svgNamespace)
  expect(svg.querySelector('title')?.textContent).toBe('Preview')
})

it.each([
  ['script elements', `<script>alert(1)</script>`],
  ['foreign content', `<foreignObject><div>unsafe</div></foreignObject>`],
  ['event attributes', `<g onclick="alert(1)" />`],
  ['script URLs', `<a href="javascript:alert(1)">link</a>`],
  ['external SVG references', `<image href="https://example.test/pixel.png" />`],
  ['external CSS references', `<path style="fill: url(https://example.test/pixel.svg#x)" />`],
  ['XML processing instructions', `<?xml-stylesheet href="https://example.test/unsafe.xsl" type="text/xsl"?>`],
])('rejects %s before the SVG can enter the live document', (_label, content) => {
  expect(() => validateMermaidSvg(`<svg xmlns="${svgNamespace}">${content}</svg>`))
    .toThrow(/unsafe SVG/i)
})

it('rejects malformed SVG markup', () => {
  expect(() => validateMermaidSvg(`<svg xmlns="${svgNamespace}"><g></svg>`))
    .toThrow(/invalid SVG/i)
})
