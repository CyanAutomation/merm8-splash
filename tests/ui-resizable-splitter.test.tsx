// @vitest-environment jsdom
import { act, createElement, type ReactNode, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import ResizableSplitter from '../app/components/ui/ResizableSplitter'

let root: Root | null = null
let container: HTMLDivElement

function mount(element: ReactNode) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root?.render(element))
}

function createPointerEvent(type: string, values: Record<string, unknown>) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(event, key, { value })
  }
  return event
}

function ControlledSplitter({ onValueChange }: { onValueChange: (value: number) => void }) {
  const [value, setValue] = useState(40)
  return createElement(ResizableSplitter, {
    orientation: 'vertical',
    primaryPanePosition: 'before',
    primaryPaneId: 'editor-pane',
    primaryPaneLabel: 'Editor pane',
    value,
    minValue: 25,
    maxValue: 75,
    onValueChange: (nextValue) => {
      onValueChange(nextValue)
      setValue(nextValue)
    },
  })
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

it('exposes a labelled, focusable separator with its primary pane value', () => {
  mount(createElement(ResizableSplitter, {
    orientation: 'vertical',
    primaryPanePosition: 'before',
    primaryPaneId: 'editor-pane',
    primaryPaneLabelledBy: 'editor-heading',
    value: 40,
    minValue: 25,
    maxValue: 75,
    onValueChange: vi.fn(),
  }))

  const splitter = container.querySelector('[role="separator"]')
  expect(splitter?.getAttribute('tabindex')).toBe('0')
  expect(splitter?.getAttribute('aria-orientation')).toBe('vertical')
  expect(splitter?.getAttribute('aria-labelledby')).toBe('editor-heading')
  expect(splitter?.getAttribute('aria-controls')).toBe('editor-pane')
  expect(splitter?.getAttribute('aria-valuenow')).toBe('40')
  expect(splitter?.getAttribute('aria-valuemin')).toBe('25')
  expect(splitter?.getAttribute('aria-valuemax')).toBe('75')
})

it('adjusts with axis-matched arrow keys, supports larger Shift steps, and exposes Home/End bounds', () => {
  const onValueChange = vi.fn()
  mount(createElement(ControlledSplitter, { onValueChange }))
  const splitter = container.querySelector('[role="separator"]') as HTMLDivElement

  act(() => splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })))
  expect(onValueChange).toHaveBeenLastCalledWith(42)

  act(() => splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true, cancelable: true })))
  expect(onValueChange).toHaveBeenLastCalledWith(32)

  act(() => splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })))
  expect(onValueChange).toHaveBeenCalledTimes(2)

  act(() => splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true })))
  expect(onValueChange).toHaveBeenLastCalledWith(25)
  act(() => splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true })))
  expect(onValueChange).toHaveBeenLastCalledWith(75)
})

it('clamps arrow adjustments to the configured range', () => {
  const onValueChange = vi.fn()
  mount(createElement(ResizableSplitter, {
    orientation: 'vertical',
    primaryPanePosition: 'before',
    primaryPaneId: 'editor-pane',
    primaryPaneLabel: 'Editor pane',
    value: 74,
    minValue: 25,
    maxValue: 75,
    onValueChange,
  }))
  const splitter = container.querySelector('[role="separator"]') as HTMLDivElement

  act(() => splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })))
  expect(onValueChange).toHaveBeenLastCalledWith(75)
})

it.each(['mouse', 'touch'] as const)('resizes a primary pane after the splitter with %s pointer input', (pointerType) => {
  const onValueChange = vi.fn()
  mount(createElement(ResizableSplitter, {
    orientation: 'horizontal',
    primaryPanePosition: 'after',
    primaryPaneId: 'results-pane',
    primaryPaneLabel: 'Results pane',
    value: 40,
    minValue: 25,
    maxValue: 75,
    onValueChange,
  }))
  Object.defineProperty(container, 'clientHeight', { configurable: true, value: 400 })
  const splitter = container.querySelector('[role="separator"]') as HTMLDivElement
  const capturePointer = vi.fn()
  Object.defineProperty(splitter, 'setPointerCapture', { configurable: true, value: capturePointer })

  act(() => splitter.dispatchEvent(createPointerEvent('pointerdown', {
    pointerId: 7,
    pointerType,
    isPrimary: true,
    button: 0,
    clientY: 200,
  })))
  expect(capturePointer).toHaveBeenCalledWith(7)

  act(() => splitter.dispatchEvent(createPointerEvent('pointermove', {
    pointerId: 7,
    pointerType,
    clientY: 240,
  })))
  expect(onValueChange).toHaveBeenLastCalledWith(30)

  act(() => splitter.dispatchEvent(createPointerEvent('pointerup', { pointerId: 7, pointerType })))
  act(() => splitter.dispatchEvent(createPointerEvent('pointermove', {
    pointerId: 7,
    pointerType,
    clientY: 280,
  })))
  expect(onValueChange).toHaveBeenCalledTimes(1)
})

it('stops the active drag when the pointer is cancelled', () => {
  const onValueChange = vi.fn()
  mount(createElement(ResizableSplitter, {
    orientation: 'vertical',
    primaryPanePosition: 'before',
    primaryPaneId: 'editor-pane',
    primaryPaneLabel: 'Editor pane',
    value: 50,
    minValue: 25,
    maxValue: 75,
    onValueChange,
  }))
  Object.defineProperty(container, 'clientWidth', { configurable: true, value: 400 })
  const splitter = container.querySelector('[role="separator"]') as HTMLDivElement

  act(() => splitter.dispatchEvent(createPointerEvent('pointerdown', {
    pointerId: 2,
    pointerType: 'touch',
    isPrimary: true,
    button: 0,
    clientX: 200,
  })))
  act(() => splitter.dispatchEvent(createPointerEvent('pointercancel', { pointerId: 2, pointerType: 'touch' })))
  act(() => splitter.dispatchEvent(createPointerEvent('pointermove', {
    pointerId: 2,
    pointerType: 'touch',
    clientX: 240,
  })))
  expect(onValueChange).not.toHaveBeenCalled()
})
