import { useId, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  CircleCheck,
  FileArchive,
} from 'lucide-react'
import { AnalysisWarnings } from '@/components/projects/new/AnalysisWarnings'
import { BuildConfiguration } from '@/components/projects/new/BuildConfiguration'
import { DetectedTechnology } from '@/components/projects/new/DetectedTechnology'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { evaluateProviderCompatibility } from '@/utils/providerCompatibility'

const METHOD_LABELS = {
  'rule-based': 'Rule-based',
  'ai-fallback': 'AI fallback',
  'ai-direct': 'AI direct',
}

export const AnalysisResult = ({
  projectName,
  result,
  onBackToUpload,
  onContinue,
}) => {
  const prefersReducedMotion = useReducedMotion()
  const continueHintId = useId()
  const [techDetailsOpen, setTechDetailsOpen] = useState(false)
  const isContinueConnected = typeof onContinue === 'function'
  const durationLabel =
    typeof result?.durationMs === 'number'
      ? `${(result.durationMs / 1000).toFixed(1)}s`
      : null

  const methodLabel = result?.analysisMethod
    ? METHOD_LABELS[result.analysisMethod] ?? result.analysisMethod
    : '—'
  const hasConfidence =
    typeof result?.confidenceScore === 'number' &&
    Number.isFinite(result.confidenceScore)
  const compatibility = evaluateProviderCompatibility({
    detectedFramework: result?.framework || result?.detectedFramework || null,
    providerCompatibility: result?.providerCompatibility || null,
    recommendedProvider: result?.recommendedProvider || null,
  })

  const detectionDetails = [
    { label: 'Package manager', value: result?.packageManager || '—' },
    { label: 'Framework version', value: result?.frameworkVersion || '—' },
    { label: 'Runtime version', value: result?.runtimeVersion || '—' },
    { label: 'Root directory', value: result?.rootDirectory || '.' },
    { label: 'Entry point', value: result?.entryPoint || '—' },
    { label: 'Analysis method', value: methodLabel },
    {
      label: 'Confidence score',
      value: hasConfidence ? `${result.confidenceScore}%` : '—',
    },
    {
      label: 'External analysis provider',
      value: result?.aiUsed
        ? result.aiProvider || 'Used (provider not specified)'
        : 'Not used',
    },
  ]

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }
      }
      className="space-y-5"
    >
      {/* Completion banner */}
      <section
        aria-labelledby="analysis-complete-heading"
        className="flex flex-col gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-5 dark:border-emerald-800/60 dark:bg-emerald-950/35 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex min-w-0 items-start gap-3">
          <CircleCheck
            className="mt-0.5 size-6 shrink-0 text-success"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h3
              id="analysis-complete-heading"
              className="text-base font-semibold text-foreground"
            >
              We&apos;ve analysed your project
            </h3>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              {projectName ? (
                <span className="font-medium text-foreground">
                  {projectName}
                </span>
              ) : null}
              {result?.uploadedZipFilename ? (
                <>
                  {projectName ? <span aria-hidden="true">·</span> : null}
                  <span className="inline-flex min-w-0 items-center gap-1">
                    <FileArchive className="size-3 shrink-0" aria-hidden="true" />
                    <span className="break-all">{result.uploadedZipFilename}</span>
                  </span>
                </>
              ) : null}
              {durationLabel ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{durationLabel}</span>
                </>
              ) : null}
            </p>
          </div>
        </div>

        {hasConfidence ? (
          <Badge
            variant="outline"
            className={cn(
              'h-6 shrink-0 self-start rounded-full px-2.5 text-xs font-medium tabular-nums sm:self-center',
              result.confidenceScore >= 90
                ? 'border-emerald-200 bg-white text-emerald-700'
                : result.confidenceScore >= 70
                  ? 'border-amber-200 bg-white text-amber-700'
                  : 'border-slate-200 bg-white text-slate-600'
            )}
          >
            {result.confidenceScore}% match
          </Badge>
        ) : null}
      </section>

      {/* Primary beginner-friendly overview */}
      <DetectedTechnology result={result} />

      {/* Compact notice only when the detected technology cannot be published yet */}
      {compatibility.recognizedButUnsupported ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/75 px-4 py-3 text-xs leading-relaxed text-amber-900"
        >
          <AlertTriangle
            className="mt-0.5 size-4 shrink-0 text-amber-700"
            aria-hidden="true"
          />
          <p>
            <strong className="font-semibold">
              {compatibility.unsupportedMessage}
            </strong>{' '}
            You can still save {result?.framework || 'this project'} to GitHub
            in the next step.
          </p>
        </div>
      ) : null}

      {/* Warnings and required actions remain visible outside collapsible details */}
      <AnalysisWarnings result={result} />

      {/* Collapsible technical details */}
      <section
        aria-labelledby="technical-details-heading"
        className="rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
      >
        <button
          type="button"
          onClick={() => setTechDetailsOpen((prev) => !prev)}
          aria-expanded={techDetailsOpen}
          aria-controls="analysis-technical-details"
          className="flex w-full items-center justify-between gap-3 rounded-xl px-5 py-4 text-left transition-colors hover:bg-background/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-6"
        >
          <div className="min-w-0">
            <h3
              id="technical-details-heading"
              className="text-sm font-semibold text-foreground"
            >
              View technical details
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Build commands, entry point, package manager, and detection method.
            </p>
          </div>
          <ChevronDown
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
              techDetailsOpen && 'rotate-180'
            )}
            aria-hidden="true"
          />
        </button>

        {techDetailsOpen ? (
          <div
            id="analysis-technical-details"
            className="space-y-5 border-t border-border p-5 sm:p-6"
          >
            <dl className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 lg:grid-cols-4">
              {detectionDetails.map((item) => (
                <div key={item.label} className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{item.label}</dt>
                  <dd
                    className="mt-0.5 break-words text-sm font-medium text-foreground"
                  >
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>

            <BuildConfiguration result={result} />
          </div>
        ) : null}
      </section>

      {/* Action bar */}
      <div className="flex flex-col-reverse gap-3 rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <Button
          type="button"
          variant="outline"
          size="lg"
          onClick={onBackToUpload}
          className="h-10 w-full gap-1.5 sm:w-auto sm:px-5"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>Back to Upload</span>
        </Button>

        <div className="flex flex-col items-stretch gap-1.5 sm:items-end">
          {isContinueConnected ? (
            <Button
              type="button"
              size="lg"
              onClick={onContinue}
              className="h-10 w-full gap-2 bg-primary px-5 text-primary-foreground hover:bg-primary-hover sm:w-auto"
            >
              <span>Continue to Project Settings</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          ) : (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    tabIndex={0}
                    aria-describedby={continueHintId}
                    className="inline-flex w-full rounded-lg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:w-auto"
                  >
                    <Button
                      type="button"
                      disabled
                      size="lg"
                      className="h-10 w-full gap-2 bg-primary px-5 text-primary-foreground hover:bg-primary-hover sm:w-auto"
                    >
                      <span>Continue to Project Settings</span>
                      <ArrowRight className="size-4" aria-hidden="true" />
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top" align="end">
                  Project settings are currently unavailable.
                </TooltipContent>
              </Tooltip>
              <p
                id={continueHintId}
                className="text-center text-xs text-muted-foreground sm:text-right"
              >
                Complete analysis to continue.
              </p>
            </>
          )}
        </div>
      </div>
    </motion.div>
  )
}
