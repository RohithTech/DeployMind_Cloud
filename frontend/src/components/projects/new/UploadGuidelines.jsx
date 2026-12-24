import { useState } from 'react'
import { CheckCircle2, ChevronDown, HelpCircle, Info } from 'lucide-react'
import { cn } from '@/lib/utils'
import { MAX_UPLOAD_SIZE_LABEL } from '@/utils/fileFormat'

const PREP_CHECKLIST = [
  `Upload one ZIP file up to ${MAX_UPLOAD_SIZE_LABEL}.`,
  'Include your complete project source files.',
  'Remove node_modules and unnecessary build files.',
  'Remove passwords, API keys and private .env files.',
  'Include package.json for supported JavaScript projects.',
]

const ZIP_GUIDE_STEPS = [
  'Open your project folder on your computer.',
  'Delete node_modules, dist/build folders, and any private .env files.',
  'Select all remaining project files (or the main project folder).',
  'Right-click and choose "Compress to ZIP file" (Windows/macOS).',
  `Check that the ZIP file is smaller than ${MAX_UPLOAD_SIZE_LABEL}, then upload it here.`,
]

export const UploadGuidelines = () => {
  const [guideOpen, setGuideOpen] = useState(false)

  return (
    <aside className="space-y-4">
      <section
        aria-labelledby="upload-guidelines-heading"
        className="rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
      >
        <h3
          id="upload-guidelines-heading"
          className="text-sm font-semibold text-foreground"
        >
          Before you upload
        </h3>

        <ul className="mt-3.5 space-y-2.5 text-xs leading-relaxed text-muted-foreground">
          {PREP_CHECKLIST.map((tip) => (
            <li key={tip} className="flex items-start gap-2">
              <CheckCircle2
                className="mt-0.5 size-3.5 shrink-0 text-success"
                aria-hidden="true"
              />
              <span>{tip}</span>
            </li>
          ))}
        </ul>

        <div className="mt-4 border-t border-border/70 pt-3">
          <button
            type="button"
            onClick={() => setGuideOpen((prev) => !prev)}
            aria-expanded={guideOpen}
            aria-controls="prepare-zip-guide"
            className="flex w-full items-center justify-between gap-2 rounded-lg py-1 text-left text-xs font-medium text-primary transition-colors hover:text-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="inline-flex items-center gap-1.5">
              <HelpCircle className="size-3.5 shrink-0" aria-hidden="true" />
              <span>How do I prepare a ZIP file?</span>
            </span>
            <ChevronDown
              className={cn(
                'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
                guideOpen && 'rotate-180'
              )}
              aria-hidden="true"
            />
          </button>

          {guideOpen ? (
            <ol
              id="prepare-zip-guide"
              className="mt-2.5 space-y-1.5 rounded-lg border border-border/70 bg-background/70 p-3 text-xs leading-relaxed text-muted-foreground"
            >
              {ZIP_GUIDE_STEPS.map((step, index) => (
                <li key={step} className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-accent text-[10px] font-semibold text-primary"
                  >
                    {index + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      </section>

      <section
        aria-label="External analysis disclosure"
        className="flex items-start gap-2.5 rounded-xl border border-border bg-card p-4 text-xs leading-relaxed text-muted-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
      >
        <Info
          className="mt-0.5 size-4 shrink-0 text-primary"
          aria-hidden="true"
        />
        <p>
          DeployMind runs automatic detection first. When automatic detection is
          insufficient, project structure information may be processed by
          configured external analysis providers (Gemini or Groq) to suggest
          setup settings. No GitHub repository or database record is created
          during analysis.
        </p>
      </section>
    </aside>
  )
}
