import { Link } from 'react-router-dom'
import { Rocket, ScanSearch, UploadCloud } from 'lucide-react'
import { Button } from '@/components/ui/button'

const STEPS = [
  {
    number: '01',
    title: 'Upload your project',
    description: 'Select your project ZIP file.',
    icon: UploadCloud,
  },
  {
    number: '02',
    title: 'Review your project',
    description: "We'll detect your technology and suggest settings.",
    icon: ScanSearch,
  },
  {
    number: '03',
    title: 'Publish your website',
    description: 'Choose a hosting platform and go live.',
    icon: Rocket,
  },
]

export const GettingStarted = () => {
  return (
    <section
      aria-labelledby="getting-started-heading"
      className="rounded-xl border border-violet-200/80 bg-gradient-to-br from-accent/70 via-white to-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-7 lg:p-8"
    >
      <div className="max-w-2xl">
        <h3
          id="getting-started-heading"
          className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl"
        >
          Let&apos;s publish your first website
        </h3>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
          Upload your project and we&apos;ll guide you through the rest.
        </p>
      </div>

      <ol className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
        {STEPS.map((step) => {
          const Icon = step.icon
          return (
            <li
              key={step.number}
              className="flex flex-col rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
            >
              <div className="flex items-center justify-between gap-3">
                <div
                  aria-hidden="true"
                  className="flex size-10 items-center justify-center rounded-lg bg-accent text-primary"
                >
                  <Icon className="size-5" strokeWidth={1.8} />
                </div>
                <span className="text-xs font-semibold tracking-wider text-primary tabular-nums">
                  {step.number}
                </span>
              </div>

              <h4 className="mt-4 text-sm font-semibold text-foreground">
                {step.title}
              </h4>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground sm:text-sm">
                {step.description}
              </p>
            </li>
          )
        })}
      </ol>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button
          size="lg"
          asChild
          className="h-11 gap-2 bg-primary px-6 text-sm font-semibold text-primary-foreground hover:bg-primary-hover"
        >
          <Link to="/projects/new">
            <UploadCloud className="size-4" aria-hidden="true" />
            <span>Upload Your First Project</span>
          </Link>
        </Button>
      </div>
    </section>
  )
}
