import { useMemo, useState } from 'react'
import { ArrowRight, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { HELP_SEARCH_ITEMS } from '@/constants/helpContent'

export const HelpSearch = ({ onSelectResult }) => {
  const [query, setQuery] = useState('')
  const normalizedQuery = query.trim().toLowerCase()

  const results = useMemo(() => {
    if (!normalizedQuery) return []

    return HELP_SEARCH_ITEMS.filter((item) =>
      [
        item.title,
        item.description,
        item.category,
        item.keywords,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(normalizedQuery)
    )
  }, [normalizedQuery])

  const selectFirstResult = (event) => {
    if (event.key === 'Enter' && results.length > 0) {
      event.preventDefault()
      onSelectResult(results[0].targetId)
    }
  }

  const handleResultSelect = (targetId) => {
    onSelectResult(targetId)
  }

  return (
    <div role="search" className="relative z-30 w-full">
      <label htmlFor="help-center-search" className="sr-only">
        Search help guides, questions, technologies, and error codes
      </label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          id="help-center-search"
          type="search"
          value={query}
          maxLength={100}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={selectFirstResult}
          placeholder="Search guides and questions"
          autoComplete="off"
          className="h-12 rounded-xl bg-white pl-12 pr-12 text-base shadow-sm sm:h-14"
        />
        {query ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setQuery('')}
            aria-label="Clear help search"
            className="absolute right-1.5 top-1/2 size-10 -translate-y-1/2 text-muted-foreground"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      {normalizedQuery ? (
        <div
          id="help-search-results"
          className="absolute inset-x-0 top-full z-30 mt-2 overflow-hidden rounded-xl border border-border bg-white text-left shadow-lg"
        >
          <p
            role="status"
            aria-live="polite"
            className="border-b border-border px-4 py-2.5 text-xs font-medium text-muted-foreground"
          >
            {results.length === 0
              ? 'No matching help articles.'
              : `${results.length} ${results.length === 1 ? 'result' : 'results'} found`}
          </p>
          {results.length > 0 ? (
            <ul
              id="help-search-result-list"
              aria-label="Help search results"
              className="max-h-72 overflow-y-auto p-1.5"
            >
              {results.map((result) => (
                <li key={result.id}>
                  <button
                    type="button"
                    onClick={() => handleResultSelect(result.targetId)}
                    className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-foreground">
                        {result.title}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {result.category}
                      </span>
                    </span>
                    <ArrowRight
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-5 text-sm text-muted-foreground">
              Try a framework name, a question, or an error code such as
              FILE_TOO_LARGE.
            </p>
          )}
        </div>
      ) : null}
    </div>
  )
}
