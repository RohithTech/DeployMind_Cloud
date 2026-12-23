import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'

const buildPageItems = (currentPage, totalPages) => {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1)
  }

  const pages = new Set([1, totalPages, currentPage])
  if (currentPage - 1 > 1) pages.add(currentPage - 1)
  if (currentPage + 1 < totalPages) pages.add(currentPage + 1)

  const sorted = [...pages].sort((a, b) => a - b)
  const items = []

  for (let i = 0; i < sorted.length; i += 1) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) {
      items.push(`ellipsis-${sorted[i - 1]}`)
    }
    items.push(sorted[i])
  }

  return items
}

export const ProjectPagination = ({
  pagination,
  onPageChange,
  disabled = false,
}) => {
  const total = pagination?.total ?? 0
  const page = pagination?.page ?? 1
  const limit = pagination?.limit ?? 10
  const totalPages = pagination?.totalPages ?? 0
  const hasPrev = Boolean(pagination?.hasPrevPage && page > 1)
  const hasNext = Boolean(pagination?.hasNextPage && page < totalPages)

  const startItem = total === 0 ? 0 : (page - 1) * limit + 1
  const endItem = total === 0 ? 0 : Math.min(page * limit, total)
  const pageItems = buildPageItems(page, totalPages)

  return (
    <nav
      aria-label="Projects pagination"
      className="flex flex-col gap-3 border-t border-border px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5"
    >
      <p className="text-center text-xs text-muted-foreground tabular-nums sm:text-left">
        {total === 0 ? (
          'Showing 0 of 0 projects'
        ) : (
          <>
            Showing{' '}
            <span className="font-medium text-foreground">
              {startItem}–{endItem}
            </span>{' '}
            of{' '}
            <span className="font-medium text-foreground">{total}</span>{' '}
            {total === 1 ? 'project' : 'projects'}
          </>
        )}
      </p>

      {totalPages > 0 ? (
        <div className="flex flex-wrap items-center justify-center gap-1.5 sm:justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || !hasPrev}
            onClick={() => onPageChange(page - 1)}
            aria-label="Previous page"
            className="h-11 gap-1 px-2.5 sm:h-8"
          >
            <ChevronLeft className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Previous</span>
          </Button>

          <div className="hidden items-center gap-1 sm:flex">
            {pageItems.map((item) =>
              typeof item === 'string' ? (
                <span
                  key={item}
                  aria-hidden="true"
                  className="px-1.5 text-xs text-muted-foreground"
                >
                  …
                </span>
              ) : (
                <Button
                  key={item}
                  type="button"
                  variant={item === page ? 'default' : 'outline'}
                  size="sm"
                  disabled={disabled}
                  onClick={() => onPageChange(item)}
                  aria-label={`Page ${item}`}
                  aria-current={item === page ? 'page' : undefined}
                  className={
                    item === page
                      ? 'h-8 min-w-8 bg-primary px-2.5 text-primary-foreground tabular-nums hover:bg-primary-hover'
                      : 'h-8 min-w-8 px-2.5 tabular-nums'
                  }
                >
                  {item}
                </Button>
              )
            )}
          </div>

          <span className="px-2 text-xs text-muted-foreground tabular-nums sm:hidden">
            Page {page} of {totalPages}
          </span>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || !hasNext}
            onClick={() => onPageChange(page + 1)}
            aria-label="Next page"
            className="h-11 gap-1 px-2.5 sm:h-8"
          >
            <span className="hidden sm:inline">Next</span>
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </nav>
  )
}
