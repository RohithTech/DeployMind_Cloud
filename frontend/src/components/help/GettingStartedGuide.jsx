import { Link } from 'react-router-dom'
import { ArrowRight, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { GETTING_STARTED_STEPS } from '@/constants/helpContent'
import cloudServerIllustration from '@/assets/illustrations/help/cloud-server.svg'
import technologyIllustration from '@/assets/illustrations/help/technology.svg'
import zipIllustration from '@/assets/illustrations/help/zip-folder.svg'

const STEPS = [
  {
    title: 'Upload',
    description: 'Select your project ZIP file.',
    illustration: zipIllustration,
    details: [
      GETTING_STARTED_STEPS[0],
      GETTING_STARTED_STEPS[1],
      GETTING_STARTED_STEPS[2],
      'Check the ZIP preparation guide if you are not sure which files to include.',
    ],
  },
  {
    title: 'Review',
    description: 'Check your project details and suggested settings.',
    illustration: technologyIllustration,
    details: [
      GETTING_STARTED_STEPS[3],
      GETTING_STARTED_STEPS[4],
      GETTING_STARTED_STEPS[5],
    ],
  },
  {
    title: 'Publish',
    description: 'Choose a hosting platform and publish your website.',
    illustration: cloudServerIllustration,
    details: [
      GETTING_STARTED_STEPS[6],
      GETTING_STARTED_STEPS[7],
      GETTING_STARTED_STEPS[8],
    ],
  },
]

export const GettingStartedGuide = () => (
  <div className="space-y-5">
    <div>
      <p className="text-sm leading-relaxed text-muted-foreground">
        Take your project from a ZIP file to a website in three manageable
        steps. Open a step for extra details.
      </p>
    </div>

    <ol className="grid gap-3 md:grid-cols-3">
      {STEPS.map((step, index) => (
        <li
          key={step.title}
          id={`getting-started-step-${index + 1}`}
          className="min-w-0 rounded-xl border border-border bg-white p-4"
        >
          <div className="flex items-center gap-3">
            <img src={step.illustration} alt="" aria-hidden="true" className="size-14 shrink-0" />
            <div>
              <p className="text-xs font-medium text-primary">Step {index + 1}</p>
              <h3 className="text-base font-semibold text-foreground">
                {step.title}
              </h3>
            </div>
          </div>
          <p className="mt-3 min-h-10 text-sm leading-relaxed text-muted-foreground">
            {step.description}
          </p>
          <details className="group mt-3 border-t border-border/70 pt-2">
            <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
              <span>More details</span>
              <ChevronDown
                className="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                aria-hidden="true"
              />
            </summary>
            <ul className="list-disc space-y-1.5 pl-5 pb-2 text-xs leading-relaxed text-muted-foreground">
              {step.details.map((detail) => (
                <li key={detail}>{detail}</li>
              ))}
            </ul>
          </details>
        </li>
      ))}
    </ol>

    <div className="flex flex-col gap-3 rounded-xl bg-accent/70 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
      <div>
        <p className="font-semibold text-foreground">Ready to begin?</p>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Start with a ZIP file of your project.
        </p>
      </div>
      <Button asChild size="lg" className="min-h-11 gap-2">
        <Link to="/projects/new">
          <span>Create Your First Project</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </Button>
    </div>
  </div>
)
