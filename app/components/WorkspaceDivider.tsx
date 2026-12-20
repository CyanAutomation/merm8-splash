'use client'

import ResizableSplitter from './ui/ResizableSplitter'

interface WorkspaceDividerProps {
  direction: 'horizontal' | 'vertical'
  currentPercentage: number
  minPercentage: number
  maxPercentage: number
  onResize: (percentage: number) => void
}

export default function WorkspaceDivider({
  direction,
  currentPercentage,
  minPercentage,
  maxPercentage,
  onResize,
}: WorkspaceDividerProps) {
  const isHorizontal = direction === 'horizontal'
  const value = isHorizontal ? 100 - currentPercentage : currentPercentage
  const minValue = isHorizontal ? 100 - maxPercentage : minPercentage
  const maxValue = isHorizontal ? 100 - minPercentage : maxPercentage

  return (
    <ResizableSplitter
      className="workspace-divider"
      orientation={direction}
      primaryPanePosition={isHorizontal ? 'after' : 'before'}
      primaryPaneId={isHorizontal ? 'workspace-results-panel' : 'workspace-editor'}
      primaryPaneLabelledBy={isHorizontal ? 'workspace-results-heading' : 'workspace-editor-heading'}
      value={value}
      minValue={minValue}
      maxValue={maxValue}
      onValueChange={(nextValue) => onResize(isHorizontal ? 100 - nextValue : nextValue)}
      style={{
        gridColumn: isHorizontal ? '1 / 4' : 2,
        gridRow: isHorizontal ? 2 : '1 / 2',
      }}
    />
  )
}
