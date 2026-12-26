import { useEffect } from 'react'
import { Check, ChevronDown, CloudUpload, Minus, Server } from 'lucide-react'
import {
  FRAMEWORK_COMPATIBILITY,
  HOSTING_GUIDE_POINTS,
  HOSTING_GUIDES,
} from '@/constants/helpContent'

export const FrameworkCompatibility = ({
  focusTargetId = null,
  showCompatibility = true,
}) => {
  useEffect(() => {
    if (!focusTargetId) return
    const target = document.getElementById(focusTargetId)
    target?.scrollIntoView({ block: 'center' })
  }, [focusTargetId])

  return (
    <div className="space-y-5">
      <header className="rounded-xl border border-primary/20 bg-accent/50 p-4">
        <p className="text-sm leading-relaxed text-muted-foreground">
          {showCompatibility
            ? 'A technology can be detected without being publishable on every platform. Check that the selected host supports your project and that its build settings are correct.'
            : 'Render and Cloudflare Pages can publish compatible static websites. Each platform needs access to your project repository and the correct build settings.'}
        </p>
      </header>

      {showCompatibility ? (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[31rem] border-collapse text-left text-sm">
            <caption className="sr-only">
              Supported technologies for Render and Cloudflare Pages
            </caption>
            <thead className="bg-secondary/70">
              <tr>
                <th scope="col" className="px-3 py-3 font-semibold text-foreground">
                  Technology
                </th>
                {HOSTING_GUIDES.map((provider) => (
                  <th
                    key={provider.id}
                    scope="col"
                    className="px-3 py-3 font-semibold text-foreground"
                  >
                    {provider.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {FRAMEWORK_COMPATIBILITY.map((row) => (
                <tr
                  key={row.id}
                  id={row.id}
                  className="scroll-mt-24 border-t border-border/80 odd:bg-card even:bg-background/50"
                >
                  <th
                    scope="row"
                    className="whitespace-nowrap px-3 py-3 font-medium text-foreground"
                  >
                    {row.framework}
                  </th>
                  {HOSTING_GUIDES.map((provider) => {
                    const compatible = row.providers.find(
                      (item) => item.id === provider.id
                    )?.supported
                    return (
                      <td key={provider.id} className="px-3 py-3">
                        <span
                          className={
                            compatible
                              ? 'inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400'
                              : 'inline-flex items-center gap-1.5 text-muted-foreground'
                          }
                        >
                          {compatible ? (
                            <Check className="size-4 shrink-0" aria-hidden="true" />
                          ) : (
                            <Minus className="size-4 shrink-0" aria-hidden="true" />
                          )}
                          {compatible ? 'Supported' : 'Not supported'}
                        </span>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        {HOSTING_GUIDES.map((provider) => {
          const ProviderIcon = provider.id === 'render' ? Server : CloudUpload
          const supported = FRAMEWORK_COMPATIBILITY.filter((item) =>
            item.providers.some(
              (candidate) =>
                candidate.id === provider.id && candidate.supported
            )
          ).map((item) => item.framework)

          return (
            <article
              key={provider.id}
              className="min-w-0 rounded-xl border border-border bg-card p-4"
            >
              <div className="flex items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
                  <ProviderIcon className="size-5" aria-hidden="true" />
                </span>
                <h3 className="font-semibold text-foreground">{provider.name}</h3>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {provider.description}
              </p>
              <p className="mt-3 text-xs font-medium text-foreground">
                Supported projects
              </p>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {supported.map((technology) => (
                  <li
                    key={technology}
                    className="rounded-full bg-accent px-2 py-1 text-xs text-primary"
                  >
                    {technology}
                  </li>
                ))}
              </ul>
            </article>
          )
        })}
      </div>

      <details id="host-details" className="group scroll-mt-24 rounded-xl border border-border bg-card">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1 text-sm font-medium text-foreground">
            How hosting and repository access work
          </span>
          <ChevronDown
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </summary>
        <div className="space-y-3 border-t border-border/70 px-4 py-4">
          {HOSTING_GUIDE_POINTS.map((point) => (
            <article key={point.title}>
              <h4 className="text-sm font-semibold text-foreground">
                {point.title}
              </h4>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                {point.text}
              </p>
            </article>
          ))}
        </div>
      </details>
    </div>
  )
}
