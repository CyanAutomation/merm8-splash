// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import WorkspaceDivider from '../app/components/WorkspaceDivider'

let root: Root | null = null
let container: HTMLDivElement

function mount(element: ReactNode) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root?.render(element))
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(() => {
  if (root) act(() => root?.unmount())
  root = null
  container?.remove()
  vi.unstubAllGlobals()
})

it('labels the vertical splitter from the editor heading and adjusts width with horizontal arrows', () => {
  const onResize = vi.fn()
  mount(createElement(WorkspaceDivider, {
    direction: 'vertical',
    currentPercentage: 40,
    minPercentage: 25,
    maxPercentage: 75,
    onResize,
  }))

  const splitter = container.querySelector('[role="separator"]') as HTMLDivElement
  expect(splitter.getAttribute('aria-labelledby')).toBe('workspace-editor-heading')
  expect(splitter.getAttribute('aria-controls')).toBe('workspace-editor')
  expect(splitter.getAttribute('aria-valuenow')).toBe('40')

  act(() => splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })))
  expect(onResize).toHaveBeenLastCalledWith(42)
})

it('labels the horizontal splitter as Results and reports the results pane size', () => {
  const onResize = vi.fn()
  mount(createElement(WorkspaceDivider, {
    direction: 'horizontal',
    currentPercentage: 40,
    minPercentage: 30,
    maxPercentage: 70,
    onResize,
  }))

  const splitter = container.querySelector('[role="separator"]') as HTMLDivElement
  expect(splitter.getAttribute('aria-labelledby')).toBe('workspace-results-heading')
  expect(splitter.getAttribute('aria-controls')).toBe('workspace-results-panel')
  expect(splitter.getAttribute('aria-valuenow')).toBe('60')
  expect(splitter.getAttribute('aria-valuemin')).toBe('30')
  expect(splitter.getAttribute('aria-valuemax')).toBe('70')

  act(() => splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })))
  expect(onResize).toHaveBeenLastCalledWith(38)
})
