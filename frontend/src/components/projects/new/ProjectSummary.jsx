import { AlertCircle, FileArchive } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { formatFileSize } from '@/utils/fileFormat'
import { evaluateProviderCompatibility } from '@/utils/providerCompatibility'

export const ProjectSummary = ({
  file,
  analysisResult,
  projectName,
  onProjectNameChange,
  description,
  onDescriptionChange,
  nameError,
  descriptionError,
  disabled = false,
}) => {
  const compatibility = evaluateProviderCompatibility({
    detectedFramework: analysisResult?.framework || null,
  })
  const recommendedProvider = compatibility.providers.find(
    (p) => p.id === compatibility.recommendedProviderId && p.supported
  )

  const summaryItems = [
    { label: 'Technology', value: analysisResult?.framework || '—' },
    { label: 'Language', value: analysisResult?.language || '—' },
    {
      label: 'Project type',
      value: analysisResult?.projectType
        ? analysisResult.projectType === 'ssr'
          ? 'SSR'
          : analysisResult.projectType.charAt(0).toUpperCase() +
            analysisResult.projectType.slice(1)
        : '—',
    },
    {
      label: 'Suggested host',
      value: recommendedProvider ? recommendedProvider.name : 'Not supported yet',
    },
  ]

  return (
    <section
      aria-labelledby="config-summary-heading"
      className="rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3
            id="config-summary-heading"
            className="text-base font-semibold text-foreground"
          >
            Project details
          </h3>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Give your project a clear name and optional description.
          </p>
        </div>

        {file ? (
          <div className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground">
            <FileArchive
              className="size-3.5 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span className="min-w-0 break-all font-medium text-foreground">
              {file.name}
            </span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0 tabular-nums">
              {formatFileSize(file.size)}
            </span>
          </div>
        ) : null}
      </div>

      {/* Detected read-only facts */}
      <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border/70 bg-background/60 p-4 sm:grid-cols-4">
        {summaryItems.map((item) => (
          <div key={item.label} className="min-w-0">
            <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              {item.label}
            </dt>
            <dd
              className="mt-0.5 break-words text-sm font-medium text-foreground"
            >
              {item.value}
            </dd>
          </div>
        ))}
      </dl>

      {/* Editable name & description */}
      <div className="mt-5 space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="config-project-name"
            className="block text-sm font-medium text-foreground"
          >
            Project name
          </label>
          <Input
            id="config-project-name"
            type="text"
            value={projectName}
            disabled={disabled}
            onChange={(event) => onProjectNameChange(event.target.value)}
            placeholder="e.g. student-portfolio"
            aria-invalid={Boolean(nameError)}
            aria-describedby={
              nameError
                ? 'config-project-name-error config-project-name-help'
                : 'config-project-name-help'
            }
            className="h-11 bg-background/60 text-base md:h-10 md:text-sm"
          />
          <p
            id="config-project-name-help"
            className="text-xs text-muted-foreground"
          >
            Use letters, numbers, dots (.), underscores (_), or hyphens (-) —
            no spaces.
          </p>
          {nameError ? (
            <p
              id="config-project-name-error"
              role="alert"
              className="flex items-start gap-1.5 text-xs font-medium text-destructive"
            >
              <AlertCircle
                className="mt-0.5 size-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>{nameError}</span>
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="config-project-description"
              className="block text-sm font-medium text-foreground"
            >
              Description{' '}
              <span className="font-normal text-muted-foreground">
                (optional)
              </span>
            </label>
            <span className="text-xs text-muted-foreground tabular-nums">
              {description.length}/500
            </span>
          </div>
          <Textarea
            id="config-project-description"
            value={description}
            disabled={disabled}
            maxLength={500}
            rows={2}
            onChange={(event) => onDescriptionChange(event.target.value)}
            placeholder="Short description of what this project does..."
            aria-invalid={Boolean(descriptionError)}
            aria-describedby={
              descriptionError ? 'config-project-description-error' : undefined
            }
            className="resize-none bg-background/60 text-base md:text-sm"
          />
          {descriptionError ? (
            <p
              id="config-project-description-error"
              role="alert"
              className="flex items-start gap-1.5 text-xs font-medium text-destructive"
            >
              <AlertCircle
                className="mt-0.5 size-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>{descriptionError}</span>
            </p>
          ) : null}
        </div>
      </div>
    </section>
  )
}
