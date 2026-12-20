'use client'

import type { RefObject } from 'react'
import { useCallback, useState } from 'react'
import type { AnalysisMetrics, Rule, Violation } from '@/lib/api'
import type { AnalysisResultState } from '@/lib/analysisResultState'
import { getExportEmptyMessage } from '@/lib/uiCopy'
import type { ResultsPanelRef } from './ResultsPanel'
import ErrorBoundary from './ErrorBoundary'
import Button from './Button'
import ExportDropdown from './ExportDropdown'
import ResultsPanel from './ResultsPanel'
import SemanticReviewResults from './SemanticReviewResults'
import { useSemanticReview } from './useSemanticReview'
import { StatusBadge, ToolbarGroup } from './ui'

export interface WorkspaceResultsProps {
  analysis: {
    violations: Violation[]
    resultState?: AnalysisResultState
    resultsAreStale?: boolean
    isAnalyzing: boolean
    analyzeError: string | null
    analysisHints: string[]
    lintSupported: boolean | null
    parseErrorDetail: string | null
    onJumpToLine: (line: number) => void
    resultsRef: RefObject<ResultsPanelRef | null>
  }
  exportOptions: {
    code: string
    endpoint: string
    enabledRules: string[]
    rules: Rule[]
  }
  metrics: {
    data: AnalysisMetrics | null
    visible: boolean
    onToggle: () => void
  }
  actions: {
    onApplySuggestedCode?: (code: string) => void
  }
}

function SemanticReviewRenderError({
  isLoading,
  onHide,
  onRetry,
}: {
  isLoading: boolean
  onHide: () => void
  onRetry: () => void
}) {
  return (
    <div role="alert" style={{ padding: '12px' }}>
      <p style={{ color: 'var(--color-error)', margin: '0 0 12px' }}>
        Semantic review response could not be displayed. Check the endpoint response and try again.
      </p>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
        <Button onClick={onHide}>Hide review</Button>
        <Button variant="primary" onClick={onRetry} disabled={isLoading}>
          {isLoading ? 'Reviewing…' : 'Try again'}
        </Button>
      </div>
    </div>
  )
}

function MetricItem({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="metric-item">
      <span className="metric-label">{label}</span>
      <span className="metric-value">{value}</span>
    </div>
  )
}

export default function WorkspaceResults({ analysis, exportOptions, metrics, actions }: WorkspaceResultsProps) {
  const hasErrors = analysis.violations.some((violation) => violation.severity === 'error')
  const resultState = analysis.resultState ?? (analysis.violations.length > 0 ? 'violations' : 'ready')
  const [showSemanticReview, setShowSemanticReview] = useState(false)
  const [semanticReviewAttempt, setSemanticReviewAttempt] = useState(0)
  const {
    result: semanticReviewResult,
    error: semanticReviewError,
    isLoading: semanticReviewLoading,
    run: runSemanticReview,
  } = useSemanticReview(exportOptions.endpoint, exportOptions.code)
  const openSemanticReview = useCallback(() => {
    setShowSemanticReview(true)
    setSemanticReviewAttempt((attempt) => attempt + 1)
    void runSemanticReview()
  }, [runSemanticReview])
  const retrySemanticReview = useCallback(() => {
    setSemanticReviewAttempt((attempt) => attempt + 1)
    void runSemanticReview({ forceRefresh: true })
  }, [runSemanticReview])

  return (
    <div className="workspace-results-content">
      <div className="workspace-results-toolbar">
        <h2 id="workspace-results-heading" className="panel-heading" style={{ marginBottom: 0 }}>
          Results{' '}
          {analysis.violations.length > 0 && (
            <StatusBadge className="results-count" tone={hasErrors ? 'error' : 'warning'}>
              {analysis.violations.length}
            </StatusBadge>
          )}
        </h2>
        <ToolbarGroup label="Results actions" className="workspace-results-actions">
          <Button
            onClick={openSemanticReview}
            disabled={!exportOptions.code.trim() || analysis.isAnalyzing || semanticReviewLoading}
            title="Review the diagram’s clarity"
            aria-expanded={showSemanticReview}
            aria-controls="semantic-review-panel"
          >
            Diagram review
          </Button>
          <ErrorBoundary>
            <ExportDropdown
              results={analysis.violations}
              code={exportOptions.code}
              endpoint={exportOptions.endpoint}
              enabledRules={exportOptions.enabledRules}
              rulesMetadata={exportOptions.rules}
              emptyResultMessage={getExportEmptyMessage(resultState)}
            />
          </ErrorBoundary>
          <details className="workspace-results-more">
            <summary aria-label="More result actions">More</summary>
            <div className="more-actions-menu" role="group" aria-label="More result actions">
              <Button
                variant={metrics.visible ? 'primary' : 'secondary'}
                aria-pressed={metrics.visible}
                onClick={metrics.onToggle}
                title="Toggle diagram metrics"
                disabled={!metrics.data}
              >
                Metrics
              </Button>
            </div>
          </details>
        </ToolbarGroup>
      </div>
      <div className="workspace-results-body">
        <ErrorBoundary>
          <ResultsPanel
            ref={analysis.resultsRef}
            results={analysis.violations}
            resultState={resultState}
            resultsAreStale={analysis.resultsAreStale}
            isAnalyzing={analysis.isAnalyzing}
            analyzeError={analysis.analyzeError}
            analysisHints={analysis.analysisHints}
            lintSupported={analysis.lintSupported}
            parseError={analysis.parseErrorDetail}
            onJumpToLine={analysis.onJumpToLine}
            showInternalHeader={false}
          />
        </ErrorBoundary>
        <div id="semantic-review-panel" className="workspace-semantic-review" hidden={!showSemanticReview}>
          {showSemanticReview && (
            <ErrorBoundary
              resetKeys={[semanticReviewAttempt, exportOptions.endpoint, exportOptions.code]}
              fallback={(
                <SemanticReviewRenderError
                  isLoading={semanticReviewLoading}
                  onHide={() => setShowSemanticReview(false)}
                  onRetry={retrySemanticReview}
                />
              )}
            >
              <SemanticReviewResults
                result={semanticReviewResult}
                error={semanticReviewError}
                isLoading={semanticReviewLoading}
                code={exportOptions.code}
                onHide={() => setShowSemanticReview(false)}
                onReviewAgain={retrySemanticReview}
                onJumpToLine={analysis.onJumpToLine}
                onApplySuggestedCode={(code) => {
                  actions.onApplySuggestedCode?.(code)
                  setShowSemanticReview(false)
                }}
              />
            </ErrorBoundary>
          )}
        </div>
      </div>
      {metrics.visible && metrics.data && (
        <section className="metrics-panel" aria-labelledby="metrics-title">
          <h3 className="metrics-title" id="metrics-title">Metrics</h3>
          <div className="metrics-grid">
            <MetricItem label="Diagram type" value={metrics.data.diagramType} />
            <MetricItem label="Nodes" value={metrics.data.nodeCount} />
            <MetricItem label="Edges" value={metrics.data.edgeCount} />
            <MetricItem label="Disconnected nodes" value={metrics.data.disconnectedNodeCount} />
            <MetricItem label="Duplicate nodes" value={metrics.data.duplicateNodeCount} />
            <MetricItem label="Max fan-in" value={metrics.data.maxFanin} />
            <MetricItem label="Max fan-out" value={metrics.data.maxFanout} />
          </div>
        </section>
      )}
    </div>
  )
}
