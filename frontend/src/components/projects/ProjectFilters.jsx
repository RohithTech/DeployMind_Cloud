import { ChevronDown, LayoutGrid, List, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import {
  FRAMEWORK_FILTER_GROUPS,
  PROJECT_LIFECYCLE_STATUS_OPTIONS,
  SORT_OPTIONS,
} from '@/utils/projectFormat'

const SELECT_CLASSES =
  'h-11 w-full appearance-none rounded-lg border border-input bg-card pl-3 pr-8 text-base text-foreground transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:h-9 sm:w-auto sm:text-sm'

export const ProjectFilters = ({
  searchValue,
  onSearchChange,
  sortValue,
  onSortChange,
  frameworkValue,
  onFrameworkChange,
  statusValue,
  onStatusChange,
  showStatusFilter = true,
  totalCount,
  isLoading,
  hasActiveFilters,
  onClearFilters,
  viewMode = 'table',
  onViewModeChange,
}) => {
  const countLabel = isLoading
    ? 'Loading projects...'
    : typeof totalCount === 'number'
      ? `${totalCount} ${totalCount === 1 ? 'project' : 'projects'}`
      : '—'

  return (
    <section
      aria-label="Search and filter projects"
      className="rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Search */}
        <div className="relative min-w-0 flex-1 lg:max-w-sm">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={searchValue}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search your projects..."
            aria-label="Search your projects"
            className="h-11 bg-background/60 pl-9 pr-9 text-base md:h-9 md:text-sm"
          />
          {searchValue ? (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-1 flex size-9 -translate-y-1/2 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:right-2.5 sm:size-5"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {/* Filters & sort */}
        <div className="grid grid-cols-1 gap-2.5 sm:flex sm:flex-wrap sm:items-center">
          <div className="relative">
            <label htmlFor="projects-framework-filter" className="sr-only">
              Filter by technology
            </label>
            <select
              id="projects-framework-filter"
              value={frameworkValue}
              onChange={(event) => onFrameworkChange(event.target.value)}
              className={SELECT_CLASSES}
            >
              <option value="">All technologies</option>
              {FRAMEWORK_FILTER_GROUPS.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.options.map((framework) => (
                    <option key={framework} value={framework}>
                      {framework}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <ChevronDown
              className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
          </div>

          {showStatusFilter ? (
            <div className="relative">
              <label htmlFor="projects-status-filter" className="sr-only">
                Filter by project status
              </label>
              <select
                id="projects-status-filter"
                value={statusValue}
                onChange={(event) => onStatusChange(event.target.value)}
                className={SELECT_CLASSES}
              >
                <option value="">All project statuses</option>
                {PROJECT_LIFECYCLE_STATUS_OPTIONS.filter(
                  (opt) => opt.value !== 'archived'
                ).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
            </div>
          ) : null}

          <div className="relative">
            <label htmlFor="projects-sort" className="sr-only">
              Sort projects
            </label>
            <select
              id="projects-sort"
              value={sortValue}
              onChange={(event) => onSortChange(event.target.value)}
              className={SELECT_CLASSES}
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDown
              className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
          </div>
        </div>
      </div>

      {/* Meta strip */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-3">
          <span className="tabular-nums">{countLabel}</span>

          {hasActiveFilters ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onClearFilters}
              className="h-7 gap-1 px-2 text-xs text-primary hover:bg-accent hover:text-primary-hover"
            >
              <X className="size-3" aria-hidden="true" />
              <span>Reset filters</span>
            </Button>
          ) : null}
        </div>

        {typeof onViewModeChange === 'function' ? (
          <div
            role="group"
            aria-label="Projects layout view"
            className="hidden items-center gap-0.5 rounded-lg border border-border bg-background/60 p-0.5 xl:inline-flex"
          >
            <button
              type="button"
              onClick={() => onViewModeChange('table')}
              aria-pressed={viewMode === 'table'}
              aria-label="Table view"
              title="Table view"
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                viewMode === 'table'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <List className="size-3.5" aria-hidden="true" />
              <span>Table</span>
            </button>
            <button
              type="button"
              onClick={() => onViewModeChange('grid')}
              aria-pressed={viewMode === 'grid'}
              aria-label="Grid view"
              title="Grid view"
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                viewMode === 'grid'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <LayoutGrid className="size-3.5" aria-hidden="true" />
              <span>Grid</span>
            </button>
          </div>
        ) : null}
      </div>
    </section>
  )
}
