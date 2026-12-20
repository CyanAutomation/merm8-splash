'use client'

import { useCallback, useEffect, useRef } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { calculateResizedPanelPercentage } from '../../../lib/panelResize'

export type SplitterOrientation = 'horizontal' | 'vertical'
export type SplitterPanePosition = 'before' | 'after'

interface ResizableSplitterBaseProps {
  orientation: SplitterOrientation
  primaryPanePosition: SplitterPanePosition
  primaryPaneId: string
  value: number
  minValue: number
  maxValue: number
  onValueChange: (value: number) => void
  className?: string
  style?: CSSProperties
}

export type ResizableSplitterProps = ResizableSplitterBaseProps & (
  | { primaryPaneLabel: string; primaryPaneLabelledBy?: never }
  | { primaryPaneLabel?: never; primaryPaneLabelledBy: string }
)

interface ActivePointer {
  element: HTMLDivElement
  pointerId: number
}

export default function ResizableSplitter({
  orientation,
  primaryPanePosition,
  primaryPaneId,
  primaryPaneLabel,
  primaryPaneLabelledBy,
  value,
  minValue,
  maxValue,
  onValueChange,
  className,
  style,
}: ResizableSplitterProps) {
  const cleanupRef = useRef<(() => void) | null>(null)
  const activePointerRef = useRef<ActivePointer | null>(null)

  const stopDragging = useCallback(() => {
    cleanupRef.current?.()
    cleanupRef.current = null

    const activePointer = activePointerRef.current
    activePointerRef.current = null
    if (
      activePointer
      && typeof activePointer.element.hasPointerCapture === 'function'
      && activePointer.element.hasPointerCapture(activePointer.pointerId)
    ) {
      try {
        activePointer.element.releasePointerCapture(activePointer.pointerId)
      } catch {
        // The browser may already have released capture after pointerup or pointercancel.
      }
    }
  }, [])

  useEffect(() => stopDragging, [stopDragging])

  const startDragging = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary) return

    stopDragging()
    const splitter = event.currentTarget
    const gridContainer = splitter.parentElement
    if (!gridContainer) return

    const pointerId = event.pointerId
    const isHorizontal = orientation === 'horizontal'
    const startPosition = isHorizontal ? event.clientY : event.clientX
    const containerSize = isHorizontal ? gridContainer.clientHeight : gridContainer.clientWidth
    const primaryPaneSign = primaryPanePosition === 'before' ? 1 : -1

    activePointerRef.current = { element: splitter, pointerId }
    try {
      splitter.setPointerCapture(pointerId)
    } catch {
      // Document-level pointer listeners continue the drag where pointer capture is unavailable.
    }

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return
      const currentPosition = isHorizontal ? moveEvent.clientY : moveEvent.clientX
      const pointerDelta = (currentPosition - startPosition) * primaryPaneSign
      onValueChange(calculateResizedPanelPercentage(
        value,
        pointerDelta,
        containerSize,
        minValue,
        maxValue
      ))
    }
    const handlePointerEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId === pointerId) stopDragging()
    }

    document.addEventListener('pointermove', handlePointerMove)
    document.addEventListener('pointerup', handlePointerEnd)
    document.addEventListener('pointercancel', handlePointerEnd)
    splitter.addEventListener('lostpointercapture', handlePointerEnd)

    cleanupRef.current = () => {
      document.removeEventListener('pointermove', handlePointerMove)
      document.removeEventListener('pointerup', handlePointerEnd)
      document.removeEventListener('pointercancel', handlePointerEnd)
      splitter.removeEventListener('lostpointercapture', handlePointerEnd)
    }
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 2
    let movement = 0
    if (orientation === 'vertical') {
      if (event.key === 'ArrowLeft') movement = -step
      if (event.key === 'ArrowRight') movement = step
    } else {
      if (event.key === 'ArrowUp') movement = -step
      if (event.key === 'ArrowDown') movement = step
    }

    if (event.key === 'Home') {
      event.preventDefault()
      onValueChange(minValue)
      return
    }
    if (event.key === 'End') {
      event.preventDefault()
      onValueChange(maxValue)
      return
    }
    if (movement === 0) return

    event.preventDefault()
    const primaryPaneSign = primaryPanePosition === 'before' ? 1 : -1
    onValueChange(Math.min(maxValue, Math.max(minValue, value + movement * primaryPaneSign)))
  }

  const classes = ['ui-splitter', className].filter(Boolean).join(' ')

  return (
    <div
      className={classes}
      data-orientation={orientation}
      role="separator"
      tabIndex={0}
      aria-orientation={orientation}
      aria-label={primaryPaneLabel}
      aria-labelledby={primaryPaneLabelledBy}
      aria-controls={primaryPaneId}
      aria-valuenow={value}
      aria-valuemin={minValue}
      aria-valuemax={maxValue}
      aria-valuetext={`${value}%`}
      style={style}
      onPointerDown={startDragging}
      onKeyDown={handleKeyDown}
    />
  )
}
