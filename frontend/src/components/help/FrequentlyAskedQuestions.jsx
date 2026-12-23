import { useEffect, useMemo, useState } from 'react'
import { Minus, Plus, Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import {
  HELP_FAQ_ITEMS,
  POPULAR_HELP_QUESTIONS,
} from '@/constants/helpContent'

export const FrequentlyAskedQuestions = ({
  popularOnly = false,
  focusTargetId = null,
}) => {
  const [query, setQuery] = useState('')
  const [activeCategory, setActiveCategory] = useState('All')
  const categories = useMemo(
    () => ['All', ...new Set(HELP_FAQ_ITEMS.map((item) => item.category).filter(Boolean))],
    []
  )

  useEffect(() => {
    if (!focusTargetId) return
    const target = document.getElementById(focusTargetId)
    if (!(target instanceof HTMLDetailsElement)) return
    target.open = true
    target.scrollIntoView({ block: 'start' })
  }, [focusTargetId])

  const questions = useMemo(() => {
    const source = popularOnly ? POPULAR_HELP_QUESTIONS : HELP_FAQ_ITEMS
    const needle = query.trim().toLowerCase()

    return source.filter((item) => {
      const matchesCategory =
        activeCategory === 'All' || item.category === activeCategory
      const matchesQuery =
        !needle ||
        [item.question, item.answer, item.keywords, item.category]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(needle)
      return matchesCategory && matchesQuery
    })
  }, [activeCategory, popularOnly, query])

  return (
    <div className="space-y-3">
      {!popularOnly ? (
        <div className="space-y-3">
          <label htmlFor="all-faq-search" className="sr-only">
            Search frequently asked questions
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id="all-faq-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search questions..."
              className="h-11 bg-white pl-10 text-base"
            />
          </div>
          <div
            role="group"
            aria-label="Filter questions by topic"
            className="flex flex-wrap gap-2"
          >
            {categories.map((category) => (
              <button
                key={category}
                type="button"
                aria-pressed={activeCategory === category}
                onClick={() => setActiveCategory(category)}
                className="min-h-9 rounded-full border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-primary motion-reduce:transition-none"
              >
                {category}
              </button>
            ))}
          </div>
          <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
            Showing {questions.length} of {HELP_FAQ_ITEMS.length} questions
          </p>
        </div>
      ) : null}

      <div className="space-y-2">
        {questions.length ? (
          questions.map((item) => {
            return (
              <details
                key={item.id}
                id={popularOnly ? undefined : item.id}
                className="group scroll-mt-24 rounded-xl border border-border/80 bg-white"
              >
                <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-xl px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0 flex-1 text-sm font-medium text-foreground">
                    {item.question}
                  </span>
                  <Plus
                    className="size-4 shrink-0 text-muted-foreground group-open:hidden"
                    aria-hidden="true"
                  />
                  <Minus
                    className="hidden size-4 shrink-0 text-primary group-open:block"
                    aria-hidden="true"
                  />
                </summary>
                <p className="border-t border-border/70 px-4 py-4 text-sm leading-relaxed text-muted-foreground">
                  {item.answer}
                </p>
              </details>
            )
          })
        ) : (
          <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            No questions match that search. Try another word or choose All.
          </p>
        )}
      </div>
    </div>
  )
}
