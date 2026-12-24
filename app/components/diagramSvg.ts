const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
const BLOCKED_SVG_ELEMENTS = new Set(['embed', 'foreignobject', 'iframe', 'object', 'script'])
const CSS_URL_PATTERN = /url\(\s*(['"]?)(.*?)\1\s*\)/gi

function invalidSvg(): Error {
  return new Error('Mermaid returned invalid SVG markup')
}

function unsafeSvg(): Error {
  return new Error('Mermaid returned unsafe SVG content')
}

function isSafeLink(value: string): boolean {
  const reference = value.trim()
  if (!reference || /^(?:#|\/|\.\/|\.\.\/)/.test(reference)) return true

  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(reference)?.[1]?.toLowerCase()
  return !scheme || ['http', 'https', 'mailto'].includes(scheme)
}

function isLocalFragment(value: string): boolean {
  const reference = value.trim()
  return !reference || reference.startsWith('#')
}

function validateCss(value: string) {
  if (/@import\b|expression\s*\(/i.test(value)) throw unsafeSvg()

  for (const match of value.matchAll(CSS_URL_PATTERN)) {
    if (!isLocalFragment(match[2] ?? '')) throw unsafeSvg()
  }
}

function validateSvgAttribute(element: Element, attribute: Attr) {
  const name = attribute.name.toLowerCase()
  if (/^on/i.test(name) || name === 'src' || name === 'srcset') throw unsafeSvg()
  if (name === 'style') validateCss(attribute.value)
  if (attribute.localName.toLowerCase() !== 'href') return

  const isAnchor = element.localName.toLowerCase() === 'a'
  const safe = isAnchor ? isSafeLink(attribute.value) : isLocalFragment(attribute.value)
  if (!safe) throw unsafeSvg()
}

function validateSvgElement(element: Element) {
  const name = element.localName.toLowerCase()
  if (element.namespaceURI !== SVG_NAMESPACE || BLOCKED_SVG_ELEMENTS.has(name)) throw unsafeSvg()
  if (name === 'style') validateCss(element.textContent ?? '')
  Array.from(element.attributes).forEach((attribute) => validateSvgAttribute(element, attribute))
}

function parseMermaidSvg(markup: string): SVGSVGElement {
  if (!markup.trim()) throw invalidSvg()
  if (/<!\s*(?:doctype|entity)\b|<\?[a-z]/i.test(markup)) throw unsafeSvg()

  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml')
  const root = parsed.documentElement
  if (
    parsed.getElementsByTagName('parsererror').length > 0
    || root.localName !== 'svg'
    || root.namespaceURI !== SVG_NAMESPACE
  ) {
    throw invalidSvg()
  }

  const elements = [root, ...Array.from(root.querySelectorAll('*'))]
  elements.forEach(validateSvgElement)

  return root as unknown as SVGSVGElement
}

export function validateMermaidSvg(markup: string): void {
  parseMermaidSvg(markup)
}

export function createSafeMermaidSvgElement(markup: string, ownerDocument: Document): SVGSVGElement {
  return ownerDocument.importNode(parseMermaidSvg(markup), true) as SVGSVGElement
}
