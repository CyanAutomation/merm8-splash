import { A2UI_CATALOG_ID, A2UI_SURFACE_ID, type A2uiComponentName, type A2uiMessage, type A2uiValidationResult } from './types'

const MAX_MESSAGES = 1
const MAX_MESSAGE_BYTES = 32_000
const MAX_COMPONENTS = 64
const MAX_COMPONENT_DEPTH = 8
const MAX_DATA_BYTES = 16_000
const MAX_DATA_DEPTH = 6
const MAX_STRING_LENGTH = 2_500

const ALLOWED_DATA_ROOTS = new Set(['summary', 'semantic', 'issues', 'presentation'])
const ALLOWED_ICONS = new Set(['check', 'error', 'info', 'warning'])
const ALLOWED_ORDERS = new Set(['summary-first', 'checks-first', 'clarity-first'])
const ALLOWED_DENSITIES = new Set(['concise', 'detailed'])
const ALLOWED_TEXT_VARIANTS = new Set(['body', 'caption'])
const ALLOWED_DIVIDER_AXES = new Set(['horizontal', 'vertical'])
const ALLOWED_LIST_DIRECTIONS = new Set(['vertical', 'horizontal'])
const DANGEROUS_DATA_KEYS = new Set(['@call', 'action', 'callAgentFunction', 'callRendererFunction', 'functionCall'])
const DANGEROUS_PATH_SEGMENTS = new Set(Object.getOwnPropertyNames(Object.prototype))
const COMPONENT_KEYS: Record<A2uiComponentName, readonly string[]> = {
  Card: ['id', 'component', 'child'],
  Column: ['id', 'component', 'children'],
  Divider: ['id', 'component', 'axis'],
  Icon: ['id', 'component', 'name'],
  List: ['id', 'component', 'children', 'direction'],
  Row: ['id', 'component', 'children'],
  Text: ['id', 'component', 'text', 'variant'],
}

type JsonRecord = Record<string, unknown>
type ValidatedComponent = {
  id: string
  component: A2uiComponentName
  childIds: string[]
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isComponentId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value)
}

function hasOnlyKeys(value: JsonRecord, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key))
}

function reject(message: string): never {
  throw new Error(message)
}

function safeJsonSize(value: unknown): number {
  try {
    const serialized = JSON.stringify(value)
    return typeof serialized === 'string' ? new TextEncoder().encode(serialized).byteLength : Number.POSITIVE_INFINITY
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

function inspectDataArray(value: unknown[], depth: number): void {
  if (value.length > 32) reject('A2UI data contains too many items.')
  for (const item of value) inspectData(item, depth + 1)
}

function inspectDataRecord(value: JsonRecord, depth: number): void {
  for (const [key, item] of Object.entries(value)) {
    if (key.length > 64) reject('A2UI data contains an invalid key.')
    if (DANGEROUS_DATA_KEYS.has(key)) reject('A2UI data contains an action or function call.')
    inspectData(item, depth + 1)
  }
}

function inspectData(value: unknown, depth = 0): void {
  if (depth > MAX_DATA_DEPTH) reject('A2UI data is too deeply nested.')
  if (typeof value === 'string') {
    if (value.length > MAX_STRING_LENGTH) reject('A2UI text is too long.')
    return
  }
  if (value === null || typeof value === 'boolean') return
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) reject('A2UI data contains an invalid number.')
    return
  }
  if (Array.isArray(value)) return inspectDataArray(value, depth)
  if (!isRecord(value)) reject('A2UI data contains an unsupported value.')
  inspectDataRecord(value, depth)
}

function inspectText(value: unknown): void {
  if (typeof value === 'string') return
  if (!isRecord(value) || Object.keys(value).length !== 1 || typeof value['@path'] !== 'string') {
    reject('A2UI text must be a literal string or a data binding.')
  }
  const path = value['@path'] as string
  if (!/^\/(summary|semantic|issues|presentation)\/[A-Za-z0-9_-]+$/.test(path)) {
    reject('A2UI text binding is outside the approved data model.')
  }
  const segment = path.slice(path.indexOf('/', 1) + 1)
  if (DANGEROUS_PATH_SEGMENTS.has(segment)) reject('A2UI text binding uses a reserved data key.')
}

function inspectOptionalEnum(value: unknown, allowed: ReadonlySet<string>, message: string): void {
  if (value !== undefined && (typeof value !== 'string' || !allowed.has(value))) reject(message)
}

function inspectChildIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_COMPONENTS) {
    reject('A2UI layout children are outside supported limits.')
  }
  const childIds = value.map((child) => {
    if (!isComponentId(child)) reject('A2UI component reference is invalid.')
    return child
  })
  if (new Set(childIds).size !== childIds.length) reject('A2UI component has duplicate child references.')
  return childIds
}

function inspectTextComponent(value: JsonRecord): string[] {
  inspectOptionalEnum(value.variant, ALLOWED_TEXT_VARIANTS, 'A2UI text variant is unsupported.')
  inspectText(value.text)
  return []
}

function inspectIconComponent(value: JsonRecord): string[] {
  if (typeof value.name !== 'string' || !ALLOWED_ICONS.has(value.name)) {
    reject('A2UI icon is outside the approved named icon set.')
  }
  return []
}

function inspectDividerComponent(value: JsonRecord): string[] {
  inspectOptionalEnum(value.axis, ALLOWED_DIVIDER_AXES, 'A2UI divider axis is unsupported.')
  return []
}

function inspectListComponent(value: JsonRecord): string[] {
  inspectOptionalEnum(value.direction, ALLOWED_LIST_DIRECTIONS, 'A2UI list direction is unsupported.')
  return inspectChildIds(value.children)
}

function inspectCardComponent(value: JsonRecord): string[] {
  if (!isComponentId(value.child)) reject('A2UI card child is invalid.')
  return [value.child]
}

function inspectLayoutComponent(value: JsonRecord): string[] {
  return inspectChildIds(value.children)
}

const inspectComponentAttributes: Record<A2uiComponentName, (value: JsonRecord) => string[]> = {
  Card: inspectCardComponent,
  Column: inspectLayoutComponent,
  Divider: inspectDividerComponent,
  Icon: inspectIconComponent,
  List: inspectListComponent,
  Row: inspectLayoutComponent,
  Text: inspectTextComponent,
}

function inspectComponent(value: unknown): ValidatedComponent {
  if (!isRecord(value) || !isComponentId(value.id)) reject('A2UI component identifier is invalid.')
  if (typeof value.component !== 'string' || !Object.hasOwn(COMPONENT_KEYS, value.component)) {
    reject('A2UI component is outside the approved subset.')
  }

  const component = value.component as A2uiComponentName
  if (!hasOnlyKeys(value, COMPONENT_KEYS[component])) reject('A2UI component contains an unsupported attribute.')
  return { id: value.id, component, childIds: inspectComponentAttributes[component](value) }
}

function indexParents(components: Map<string, ValidatedComponent>): Map<string, string> {
  const parentByChild = new Map<string, string>()
  for (const component of components.values()) {
    for (const childId of component.childIds) {
      if (!components.has(childId)) reject('A2UI component reference is missing.')
      if (parentByChild.has(childId)) reject('A2UI component has multiple parents.')
      parentByChild.set(childId, component.id)
    }
  }
  return parentByChild
}

function visitComponent(
  componentId: string,
  depth: number,
  components: Map<string, ValidatedComponent>,
  visiting: Set<string>,
  visited: Set<string>,
): void {
  if (depth > MAX_COMPONENT_DEPTH) reject('A2UI component tree is too deep.')
  if (visiting.has(componentId)) reject('A2UI component cycle detected.')
  if (visited.has(componentId)) reject('A2UI component has multiple parents.')
  const component = components.get(componentId)
  if (!component) reject('A2UI component reference is missing.')

  visiting.add(componentId)
  for (const childId of component.childIds) visitComponent(childId, depth + 1, components, visiting, visited)
  visiting.delete(componentId)
  visited.add(componentId)
}

function validateTopology(components: Map<string, ValidatedComponent>): void {
  if (!components.has('root')) reject('A2UI surface root is missing.')
  if (indexParents(components).has('root')) reject('A2UI surface root cannot have a parent.')
  const visited = new Set<string>()
  visitComponent('root', 0, components, new Set(), visited)
  if (visited.size !== components.size) reject('A2UI surface contains unreachable components.')
}

function inspectSurfaceEnvelope(value: unknown): JsonRecord {
  if (!isRecord(value) || !hasOnlyKeys(value, ['version', 'createSurface']) || value.version !== '1.0') {
    reject('A2UI message envelope is unsupported.')
  }
  const surface = value.createSurface
  if (!isRecord(surface) || !hasOnlyKeys(surface, ['surfaceId', 'catalogId', 'sendDataModel', 'components', 'dataModel'])) {
    reject('A2UI surface envelope is unsupported.')
  }
  return surface
}

function inspectSurfaceIdentity(surface: JsonRecord): void {
  if (surface.surfaceId !== A2UI_SURFACE_ID || surface.catalogId !== A2UI_CATALOG_ID ||
    (Object.hasOwn(surface, 'sendDataModel') && surface.sendDataModel !== false)) {
    reject('A2UI surface identity or configuration is not allowed.')
  }
}

function inspectDataModel(value: unknown): void {
  if (!isRecord(value) || Object.keys(value).some((key) => !ALLOWED_DATA_ROOTS.has(key))) {
    reject('A2UI data model contains an unsupported root.')
  }
  const presentation = value.presentation
  if (!isRecord(presentation) || typeof presentation.order !== 'string' || !ALLOWED_ORDERS.has(presentation.order) ||
    typeof presentation.density !== 'string' || !ALLOWED_DENSITIES.has(presentation.density)) {
    reject('A2UI presentation choices are outside the approved layout set.')
  }
  inspectData(value)
  if (safeJsonSize(value) > MAX_DATA_BYTES) reject('A2UI data model is too large.')
}

function inspectComponents(value: unknown): Map<string, ValidatedComponent> {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_COMPONENTS) {
    reject('A2UI component count is outside supported limits.')
  }
  const components = new Map<string, ValidatedComponent>()
  for (const item of value) {
    const component = inspectComponent(item)
    if (components.has(component.id)) reject('A2UI component IDs must be unique.')
    components.set(component.id, component)
  }
  return components
}

function inspectMessage(value: unknown): number {
  const surface = inspectSurfaceEnvelope(value)
  inspectSurfaceIdentity(surface)
  inspectDataModel(surface.dataModel)
  const components = inspectComponents(surface.components)
  validateTopology(components)
  return components.size
}

/** Validates Splash's read-only A2UI v1.0 subset before it reaches React. */
export function validateA2uiMessages(value: unknown): A2uiValidationResult {
  if (!Array.isArray(value) || value.length !== MAX_MESSAGES) {
    return { ok: false, reason: 'A2UI message stream is empty or too large.' }
  }
  if (safeJsonSize(value) > MAX_MESSAGE_BYTES) return { ok: false, reason: 'A2UI message stream is too large.' }

  try {
    const componentCount = inspectMessage(value[0])
    return { ok: true, surfaceId: A2UI_SURFACE_ID, componentCount, messages: value as A2uiMessage[] }
  } catch {
    return { ok: false, reason: 'A2UI message stream failed protocol or catalog validation.' }
  }
}
