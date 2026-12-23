import { useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  File,
  Folder,
  ShieldAlert,
  XCircle,
} from 'lucide-react'
import {
  ZIP_EXCLUDED_FILES,
  ZIP_INCLUDED_FILES,
  ZIP_PROJECT_STRUCTURES,
  ZIP_WINDOWS_STEPS,
} from '@/constants/helpContent'
import { MAX_UPLOAD_SIZE_LABEL } from '@/utils/fileFormat'

export const ZipPreparationGuide = () => {
  const [selectedProject, setSelectedProject] = useState(ZIP_PROJECT_STRUCTURES[0].id)
  const activeStructure =
    ZIP_PROJECT_STRUCTURES.find((structure) => structure.id === selectedProject) ||
    ZIP_PROJECT_STRUCTURES[0]

  const handleTabKeyDown = (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()

    const tabs = Array.from(
      event.currentTarget.closest('[role="tablist"]').querySelectorAll('[role="tab"]')
    )
    const currentIndex = tabs.indexOf(event.currentTarget)
    const nextIndex =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tabs.length - 1
          : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) %
            tabs.length

    tabs[nextIndex]?.focus()
    tabs[nextIndex]?.click()
  }

  return (
    <div className="space-y-5">
      <header className="rounded-xl border border-violet-100 bg-accent/60 p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-white text-amber-600 shadow-sm">
            <Folder className="size-6" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="font-semibold text-foreground">
              A clean ZIP makes setup easier
            </h3>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              Include your source and required configuration. The maximum upload
              size is{' '}
              <strong className="font-semibold text-foreground">
                {MAX_UPLOAD_SIZE_LABEL}
              </strong>
              . Always review source files before uploading.
            </p>
            <details className="group mt-3 rounded-xl border border-border bg-white">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                How project analysis uses project information
                <ChevronDown
                  className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
                  aria-hidden="true"
                />
              </summary>
              <p className="border-t border-border/70 px-3 py-3 text-xs leading-relaxed text-muted-foreground">
                DeployMind tries automatic detection first. If that is not enough,
                project-structure information may be processed by configured
                external analysis providers (Gemini or Groq) to suggest setup
                settings. No GitHub repository or database record is created
                during analysis.
              </p>
            </details>
          </div>
        </div>
      </header>

      <section aria-labelledby="zip-include-heading" className="grid gap-4 md:grid-cols-2">
        <article className="rounded-xl border border-border bg-white p-4">
          <h3 id="zip-include-heading" className="font-semibold text-foreground">
            Files to include
          </h3>
          <ul className="mt-3 space-y-3">
            {ZIP_INCLUDED_FILES.map((item) => (
              <li key={item.title} className="flex items-start gap-2.5">
                <CheckCircle2
                  className="mt-0.5 size-4 shrink-0 text-emerald-600"
                  aria-hidden="true"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-foreground">
                    {item.title}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    {item.text}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </article>

        <article className="rounded-xl border border-amber-200 bg-amber-50/40 p-4">
          <div className="flex items-center gap-2">
            <ShieldAlert className="size-5 shrink-0 text-amber-700" aria-hidden="true" />
            <h3 className="font-semibold text-foreground">Files to remove</h3>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Automatic checks help, but you are responsible for keeping private
            information out of your archive.
          </p>
          <ul className="mt-3 space-y-2.5">
            {ZIP_EXCLUDED_FILES.map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <XCircle
                  className="mt-0.5 size-4 shrink-0 text-red-600"
                  aria-hidden="true"
                />
                <span className="text-xs leading-relaxed text-muted-foreground">
                  {item}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs leading-relaxed text-amber-950">
            Never upload API keys, passwords, private certificates, or personal
            data that should not be shared.
          </p>
        </article>
      </section>

      <section aria-labelledby="zip-example-heading">
        <h3 id="zip-example-heading" className="font-semibold text-foreground">
          Example project structure
        </h3>
        <div
          role="tablist"
          aria-label="Choose a project example"
          className="mt-3 flex flex-wrap gap-2"
        >
          {ZIP_PROJECT_STRUCTURES.map((structure) => (
            <button
              key={structure.id}
              type="button"
              role="tab"
              id={`zip-tab-${structure.id}`}
              aria-selected={selectedProject === structure.id}
              aria-controls="zip-project-example"
              tabIndex={selectedProject === structure.id ? 0 : -1}
              onClick={() => setSelectedProject(structure.id)}
              onKeyDown={handleTabKeyDown}
              className="min-h-10 rounded-lg border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none aria-selected:border-primary aria-selected:bg-accent aria-selected:text-primary"
            >
              {structure.title}
            </button>
          ))}
        </div>
        <div
          id="zip-project-example"
          role="tabpanel"
          aria-labelledby={`zip-tab-${activeStructure.id}`}
          tabIndex={0}
          className="mt-3 rounded-xl border border-border bg-white p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <p className="text-sm leading-relaxed text-muted-foreground">
            {activeStructure.description}
          </p>
          <ul className="mt-3 space-y-1 rounded-lg bg-background/70 p-3 font-mono text-xs">
            {activeStructure.files.map((entry) => {
              const Icon = entry.type === 'folder' ? Folder : File
              return (
                <li
                  key={`${entry.depth}-${entry.name}`}
                  className="flex min-w-0 items-center gap-2 py-0.5"
                  style={{ paddingLeft: `${entry.depth * 1.1}rem` }}
                >
                  <Icon
                    className={
                      entry.type === 'folder'
                        ? 'size-3.5 shrink-0 text-amber-600'
                        : 'size-3.5 shrink-0 text-primary'
                    }
                    aria-hidden="true"
                  />
                  <span className="break-all">{entry.name}</span>
                </li>
              )
            })}
          </ul>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Vanilla Vite and Vue + Vite use the same general idea: include
          package.json, source files, the project entry file, and the required
          configuration. Check the compatibility guide before choosing a host.
        </p>
      </section>

      <details className="group rounded-xl border border-border bg-white">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1 text-sm font-medium text-foreground">
            How to create a ZIP on Windows
          </span>
          <ChevronDown
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </summary>
        <ol className="space-y-2 border-t border-border/70 px-4 py-4">
          {ZIP_WINDOWS_STEPS.map((step, index) => (
            <li
              key={step}
              className="flex items-start gap-2.5 text-sm leading-relaxed text-muted-foreground"
            >
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-primary">
                {index + 1}
              </span>
              {step}
            </li>
          ))}
        </ol>
      </details>
    </div>
  )
}
