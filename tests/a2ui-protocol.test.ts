import { expect, it } from 'vitest'
import { validateA2uiMessages } from '../lib/a2ui/protocol'
import basicCatalogFixture from '../lib/a2ui/basic-catalog-v1.json'
import { A2UI_CATALOG_ID, A2UI_SURFACE_ID } from '../lib/a2ui/types'

it('keeps the official v1.0 Basic Catalog fixture as an independent parity reference', () => {
  expect(basicCatalogFixture.catalogId).toBe(A2UI_CATALOG_ID)
  expect(basicCatalogFixture.protocolVersion).toBe('1.0')
  expect(Object.keys(basicCatalogFixture.components)).toEqual(expect.arrayContaining([
    'Card', 'Column', 'Divider', 'Icon', 'List', 'Row', 'Text',
  ]))
})

function message(overrides: Record<string, unknown> = {}) {
  return {
    version: '1.0',
    createSurface: {
      surfaceId: A2UI_SURFACE_ID,
      catalogId: A2UI_CATALOG_ID,
      sendDataModel: false,
      components: [
        { id: 'root', component: 'Column', children: ['summaryCard'] },
        { id: 'summaryCard', component: 'Card', child: 'summaryContent' },
        { id: 'summaryContent', component: 'Column', children: ['summaryTitle'] },
        { id: 'summaryTitle', component: 'Text', variant: 'body', text: { '@path': '/summary/title' } },
      ],
      dataModel: {
        presentation: { order: 'summary-first', density: 'concise' },
        summary: { title: 'Diagram review' },
      },
      ...overrides,
    },
  }
}

it('validates a single A2UI v1.0 review surface against the official Basic Catalog', () => {
  const result = validateA2uiMessages([message()])

  expect(result.ok).toBe(true)
  expect(result.surfaceId).toBe(A2UI_SURFACE_ID)
  expect(result.componentCount).toBe(4)
})

it('rejects wrong surface and catalog identities', () => {
  expect(validateA2uiMessages([message({ surfaceId: 'other' })]).ok).toBe(false)
  expect(validateA2uiMessages([message({ catalogId: 'https://example.test/catalog.json' })]).ok).toBe(false)
})

it('rejects components and operations outside the approved read-only review subset', () => {
  const unsupported = message({
    components: [
      { id: 'root', component: 'Column', children: ['input'] },
      { id: 'input', component: 'TextField', value: { '@path': '/summary/title' } },
    ],
  })
  expect(validateA2uiMessages([unsupported]).ok).toBe(false)
  expect(validateA2uiMessages([{ version: '1.0', updateComponents: { surfaceId: A2UI_SURFACE_ID, components: [] } }]).ok).toBe(false)
})

it('accepts static lists, dividers, and approved named icons', () => {
  const valid = message({
    components: [
      { id: 'root', component: 'Column', children: ['reviewList'] },
      { id: 'reviewList', component: 'List', direction: 'vertical', children: ['passIcon', 'divider', 'summary'] },
      { id: 'passIcon', component: 'Icon', name: 'check' },
      { id: 'divider', component: 'Divider', axis: 'horizontal' },
      { id: 'summary', component: 'Text', text: { '@path': '/summary/title' } },
    ],
  })

  expect(validateA2uiMessages([valid]).ok).toBe(true)
})

it('accepts Row and rejects attributes outside the read-only renderer subset', () => {
  const row = message({
    components: [
      { id: 'root', component: 'Row', children: ['label'] },
      { id: 'label', component: 'Text', text: 'Row content' },
    ],
  })
  const extraAttribute = message({
    components: [{ id: 'root', component: 'Text', text: 'Safe text', '@metadata': { extensions: {} } }],
  })
  const malformedAttribute = message({
    components: [{ id: 'root', component: 'Divider', axis: 'diagonal' }],
  })

  expect(validateA2uiMessages([row]).ok).toBe(true)
  expect(validateA2uiMessages([extraAttribute]).ok).toBe(false)
  expect(validateA2uiMessages([malformedAttribute]).ok).toBe(false)
})

it('rejects empty static layout children', () => {
  const emptyLayouts = ['Column', 'List', 'Row'].map((component) => message({
    components: [{ id: 'root', component, children: [] }],
  }))

  expect(emptyLayouts.map((invalid) => validateA2uiMessages([invalid]).ok)).toEqual([false, false, false])
})

it('accepts the full detailed A2UI surface emitted by Merm8 v13', () => {
  const merm8Surface = message({
    components: [
      { id: 'root', component: 'Column', children: ['issuesCard', 'summaryCard', 'semanticCard'] },
      { id: 'summaryCard', component: 'Card', child: 'summaryContent' },
      { id: 'summaryContent', component: 'Column', children: ['summaryTitle', 'purposeText', 'priorityText'] },
      { id: 'summaryTitle', component: 'Text', text: { '@path': '/summary/title' }, variant: 'body' },
      { id: 'purposeText', component: 'Text', text: { '@path': '/summary/purpose' } },
      { id: 'priorityText', component: 'Text', text: { '@path': '/summary/priority' } },
      { id: 'semanticCard', component: 'Card', child: 'semanticContent' },
      { id: 'semanticContent', component: 'Column', children: ['semanticTitle', 'labelsText', 'branchesText', 'abstractionText', 'ambiguityText'] },
      { id: 'semanticTitle', component: 'Text', text: { '@path': '/semantic/title' }, variant: 'body' },
      { id: 'labelsText', component: 'Text', text: { '@path': '/semantic/labels' } },
      { id: 'branchesText', component: 'Text', text: { '@path': '/semantic/branches' } },
      { id: 'abstractionText', component: 'Text', text: { '@path': '/semantic/abstraction' } },
      { id: 'ambiguityText', component: 'Text', text: { '@path': '/semantic/ambiguity' } },
      { id: 'issuesCard', component: 'Card', child: 'issuesContent' },
      { id: 'issuesContent', component: 'Column', children: ['issuesTitle', 'issuesSummary', 'issuesDetails'] },
      { id: 'issuesTitle', component: 'Text', text: { '@path': '/issues/title' }, variant: 'body' },
      { id: 'issuesSummary', component: 'Text', text: { '@path': '/issues/summary' } },
      { id: 'issuesDetails', component: 'Text', text: { '@path': '/issues/details' } },
    ],
    dataModel: {
      presentation: { order: 'checks-first', density: 'detailed' },
      summary: { title: 'Diagram review', purpose: 'Purpose: Process', priority: 'Review priority: high' },
      semantic: {
        title: 'Semantic signals',
        labels: 'Labels: Clear',
        branches: 'Branches: Needs clarification',
        abstraction: 'Abstraction: Consistent',
        ambiguity: 'Ambiguity: Detected',
      },
      issues: { title: 'Deterministic checks', summary: '1 deterministic issues.', details: 'WARNING · no-cycles: Cycle detected' },
    },
  })

  const result = validateA2uiMessages([merm8Surface])
  expect(result.ok).toBe(true)
  expect(result.componentCount).toBe(18)
})

it('accepts scalar v1.0 data bindings and rejects callable dynamic values', () => {
  const binding = message({
    components: [{ id: 'root', component: 'Text', text: { '@path': '/semantic/summary' } }],
    dataModel: {
      presentation: { order: 'summary-first', density: 'concise' },
      semantic: { summary: 'Labels: Clear' },
    },
  })
  const call = message({
    components: [{ id: 'root', component: 'Text', text: { '@call': 'formatString', args: { value: 'unsafe' } } }],
  })

  expect(validateA2uiMessages([binding]).ok).toBe(true)
  expect(validateA2uiMessages([call]).ok).toBe(false)
})

it('rejects unapproved icon names and dynamic list templates', () => {
  const unsupportedIcon = message({
    components: [
      { id: 'root', component: 'Icon', name: { svgPath: '<script/>' } },
    ],
  })
  const dynamicList = message({
    components: [
      { id: 'root', component: 'List', children: { path: '/issues/items', componentId: 'item' } },
      { id: 'item', component: 'Text', text: { '@path': '/title' } },
    ],
  })

  expect(validateA2uiMessages([unsupportedIcon]).ok).toBe(false)
  expect(validateA2uiMessages([dynamicList]).ok).toBe(false)
})

it('rejects duplicate IDs, unsafe bindings, and oversized streams', () => {
  const duplicateIds = message({
    components: [
      { id: 'root', component: 'Column', children: ['summaryCard'] },
      { id: 'root', component: 'Text', text: 'duplicate' },
    ],
  })
  const unsafeBinding = message({
    components: [
      { id: 'root', component: 'Text', text: { '@path': '/secrets/token' } },
    ],
  })
  const oversized = message({
    dataModel: {
      presentation: { order: 'summary-first', density: 'concise' },
      summary: { title: 'x'.repeat(40_000) },
    },
  })

  expect(validateA2uiMessages([duplicateIds]).ok).toBe(false)
  expect(validateA2uiMessages([unsafeBinding]).ok).toBe(false)
  expect(new TextEncoder().encode(JSON.stringify([oversized])).byteLength).toBeGreaterThan(32_000)
  expect(validateA2uiMessages([oversized]).ok).toBe(false)
})

it('rejects host function calls hidden in data and prototype-property bindings', () => {
  const hiddenCall = message({
    dataModel: {
      presentation: { order: 'summary-first', density: 'concise' },
      summary: { title: 'Safe title', extra: { '@call': 'openUrl', args: { url: 'javascript:alert(1)' } } },
    },
  })
  const prototypeBinding = message({
    components: [
      { id: 'root', component: 'Text', text: { '@path': '/summary/__proto__' } },
    ],
  })

  expect([validateA2uiMessages([hiddenCall]).ok, validateA2uiMessages([prototypeBinding]).ok]).toEqual([false, false])
})

it('rejects duplicate child references, multiple parents, missing references, cycles, and unreachable nodes', () => {
  const invalidTopologies = [
    message({
      components: [
        { id: 'root', component: 'Column', children: ['leaf', 'leaf'] },
        { id: 'leaf', component: 'Text', text: 'Leaf' },
      ],
    }),
    message({
      components: [
        { id: 'root', component: 'Column', children: ['left', 'right'] },
        { id: 'left', component: 'Column', children: ['shared'] },
        { id: 'right', component: 'Column', children: ['shared'] },
        { id: 'shared', component: 'Text', text: 'Shared child' },
      ],
    }),
    message({ components: [{ id: 'root', component: 'Column', children: ['missing'] }] }),
    message({ components: [{ id: 'other', component: 'Text', text: 'Missing root' }] }),
    message({
      components: [
        { id: 'root', component: 'Column', children: ['loop'] },
        { id: 'loop', component: 'Column', children: ['root'] },
      ],
    }),
    message({
      components: [
        { id: 'root', component: 'Text', text: 'Root' },
        { id: 'orphan', component: 'Text', text: 'Unreachable' },
      ],
    }),
  ]

  expect(invalidTopologies.map((invalid) => validateA2uiMessages([invalid]).ok)).toEqual([
    false,
    false,
    false,
    false,
    false,
    false,
  ])
})

it('rejects a message over the byte limit when each individual text value is otherwise safe', () => {
  const childIds = Array.from({ length: 16 }, (_, index) => `text${index}`)
  const oversized = message({
    components: [
      { id: 'root', component: 'Column', children: childIds },
      ...childIds.map((id) => ({ id, component: 'Text', text: 'x'.repeat(2_200) })),
    ],
  })

  expect(new TextEncoder().encode(JSON.stringify([oversized])).byteLength).toBeGreaterThan(32_000)
  expect(validateA2uiMessages([oversized]).ok).toBe(false)
})

it('enforces message count, data depth, collection, byte, component, and tree depth limits', () => {
  const tooDeep: Record<string, unknown> = { leaf: 'value' }
  for (let index = 0; index < 7; index += 1) Object.assign(tooDeep, { nested: { ...tooDeep } })

  const tooManyComponents = message({
    components: [
      { id: 'root', component: 'Column', children: Array.from({ length: 64 }, (_, index) => `item${index}`) },
      ...Array.from({ length: 64 }, (_, index) => ({ id: `item${index}`, component: 'Text', text: 'Item' })),
    ],
  })
  const tooDeepTree = message({
    components: Array.from({ length: 10 }, (_, index) => ({
      id: index === 0 ? 'root' : `level${index}`,
      component: index === 9 ? 'Text' : 'Column',
      ...(index === 9 ? { text: 'Too deep' } : { children: [`level${index + 1}`] }),
    })),
  })
  const oversizedData = message({
    dataModel: {
      presentation: { order: 'summary-first', density: 'concise' },
      summary: Object.fromEntries(Array.from({ length: 7 }, (_, index) => [`entry${index}`, 'x'.repeat(2_400)])),
    },
  })
  const excessiveCollection = message({
    dataModel: {
      presentation: { order: 'summary-first', density: 'concise' },
      summary: { items: Array.from({ length: 33 }, (_, index) => `item${index}`) },
    },
  })
  const tooDeepData = message({
    dataModel: {
      presentation: { order: 'summary-first', density: 'concise' },
      summary: { value: tooDeep },
    },
  })

  expect(validateA2uiMessages([]).ok).toBe(false)
  expect(validateA2uiMessages([message(), message()]).ok).toBe(false)
  expect(validateA2uiMessages([tooDeepData]).ok).toBe(false)
  expect(validateA2uiMessages([excessiveCollection]).ok).toBe(false)
  expect(validateA2uiMessages([oversizedData]).ok).toBe(false)
  expect(validateA2uiMessages([tooManyComponents]).ok).toBe(false)
  expect(validateA2uiMessages([tooDeepTree]).ok).toBe(false)
})

it('rejects layout choices that JEV is not permitted to select', () => {
  const invalid = message({
    dataModel: {
      presentation: { order: 'user-defined', density: 'concise' },
      summary: { title: 'Diagram review' },
    },
  })

  expect(validateA2uiMessages([invalid]).ok).toBe(false)
})
