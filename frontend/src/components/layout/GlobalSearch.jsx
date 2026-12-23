import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  ArrowRight,
  CircleHelp,
  FolderKanban,
  LayoutDashboard,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Settings,
} from 'lucide-react'
import { SearchProjectItem } from '@/components/layout/SearchProjectItem'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import { useProjects } from '@/hooks/useProjects'
import { mapProjectForDashboard } from '@/services/project.service'

const QUICK_ACTIONS = [
  {
    id: 'new-project',
    label: 'New Project',
    description: 'Upload a project ZIP to get started',
    path: '/projects/new',
    icon: Plus,
    keywords: 'upload create add website deploy',
  },
  {
    id: 'view-projects',
    label: 'View All Projects',
    description: 'Browse and filter your projects',
    path: '/projects',
    icon: FolderKanban,
    keywords: 'list manage all repos websites',
  },
]

const NAVIGATION_ITEMS = [
  {
    id: 'nav-dashboard',
    label: 'Dashboard',
    path: '/dashboard',
    icon: LayoutDashboard,
    keywords: 'home overview summary',
  },
  {
    id: 'nav-projects',
    label: 'Projects',
    path: '/projects',
    icon: FolderKanban,
    keywords: 'apps repositories list',
  },
  {
    id: 'nav-settings',
    label: 'Settings',
    path: '/settings',
    icon: Settings,
    description: 'Manage your profile and account security',
    keywords: 'settings profile account name email security sessions',
  },
  {
    id: 'nav-help',
    label: 'Help & Support',
    path: '/help',
    icon: CircleHelp,
    description: 'Find guides, FAQs, and deployment troubleshooting',
    keywords: 'help support FAQ documentation guide error framework',
  },
]

const matchesLocalQuery = (item, query) => {
  if (!query) return true
  const needle = query.toLowerCase()
  return (
    item.label.toLowerCase().includes(needle) ||
    (item.description && item.description.toLowerCase().includes(needle)) ||
    (item.keywords && item.keywords.toLowerCase().includes(needle))
  )
}

export const GlobalSearch = ({ open, onOpenChange }) => {
  const navigate = useNavigate()
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')

  const trimmedInput = searchInput.trim().slice(0, 100)

  // Debounce backend search (~300ms)
  useEffect(() => {
    if (!open || !trimmedInput) return undefined

    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmedInput)
    }, 300)

    return () => window.clearTimeout(timer)
  }, [trimmedInput, open])

  const effectiveDebouncedQuery = open && trimmedInput ? debouncedQuery : ''
  const shouldFetchProjects = Boolean(open && effectiveDebouncedQuery)

  const handleDialogOpenChange = (nextOpen) => {
    if (!nextOpen) {
      setSearchInput('')
      setDebouncedQuery('')
    }
    onOpenChange(nextOpen)
  }

  const handleSearchInputChange = (nextValue) => {
    setSearchInput(nextValue)
    if (!nextValue.trim()) {
      setDebouncedQuery('')
    }
  }

  const {
    data,
    isFetching,
    isError,
    isSuccess,
    error,
    refetch,
  } = useProjects(
    {
      page: 1,
      limit: 5,
      search: effectiveDebouncedQuery,
      sortBy: 'updatedAt',
      sortOrder: 'desc',
    },
    {
      enabled: shouldFetchProjects,
      staleTime: 15 * 1000,
    }
  )

  const matchingProjects =
    shouldFetchProjects && isSuccess
      ? data.projects.map(mapProjectForDashboard).filter(Boolean)
      : []

  const filteredQuickActions = QUICK_ACTIONS.filter((item) =>
    matchesLocalQuery(item, trimmedInput)
  )
  const filteredNavItems = NAVIGATION_ITEMS.filter((item) =>
    matchesLocalQuery(item, trimmedInput)
  )

  const isTypingDebounce = Boolean(
    trimmedInput && trimmedInput !== effectiveDebouncedQuery
  )
  const isSearching = shouldFetchProjects && (isFetching || isTypingDebounce)

  const handleSelectPath = (path) => {
    handleDialogOpenChange(false)
    navigate(path)
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={handleDialogOpenChange}
      title="Search DeployMind"
      description="Search your projects or jump to a quick action"
      className="w-[calc(100%-1.5rem)] max-w-[600px] border border-border bg-popover p-0 shadow-lg"
      showCloseButton
    >
      <Command
        shouldFilter={false}
        className="rounded-xl bg-popover p-0 [&_[data-slot=command-input-wrapper]]:p-2.5 [&_[data-slot=command-input-wrapper]]:pr-10 [&_[data-slot=command-input-wrapper]]:pb-2"
      >
        <CommandInput
          value={searchInput}
          maxLength={100}
          onValueChange={handleSearchInputChange}
          placeholder="Search projects or find an action..."
          aria-label="Search projects or find an action"
        />

        <CommandList className="max-h-[65vh] overflow-y-auto px-2 pb-2 sm:max-h-[380px]">
          {/* Quick Actions (always available even if project API fails) */}
          {filteredQuickActions.length > 0 ? (
            <CommandGroup heading="Quick Actions">
              {filteredQuickActions.map((item) => {
                const Icon = item.icon
                return (
                  <CommandItem
                    key={item.id}
                    value={item.id}
                    onSelect={() => handleSelectPath(item.path)}
                    className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 data-selected:bg-accent data-selected:text-foreground"
                  >
                    <div
                      aria-hidden="true"
                      className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-primary"
                    >
                      <Icon className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">
                        {item.label}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {item.description}
                      </p>
                    </div>
                    <ArrowRight
                      className="size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  </CommandItem>
                )
              })}
            </CommandGroup>
          ) : null}

          {/* Navigation */}
          {filteredNavItems.length > 0 ? (
            <CommandGroup heading="Navigation">
              {filteredNavItems.map((item) => {
                const Icon = item.icon
                return (
                  <CommandItem
                    key={item.id}
                    value={item.id}
                    onSelect={() => handleSelectPath(item.path)}
                    className="flex min-h-[40px] cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 data-selected:bg-accent data-selected:text-foreground"
                  >
                    <Icon
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span className="text-sm font-medium text-foreground">
                      {item.label}
                    </span>
                  </CommandItem>
                )
              })}
            </CommandGroup>
          ) : null}

          {/* Matching Projects (real backend query only when query is non-empty) */}
          {trimmedInput ? (
            <>
              {filteredQuickActions.length > 0 || filteredNavItems.length > 0 ? (
                <CommandSeparator className="my-1.5" />
              ) : null}

              <CommandGroup heading="Matching Projects">
                {isSearching ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="flex items-center justify-center gap-2 px-3 py-6 text-xs text-muted-foreground"
                  >
                    <Loader2
                      className="size-4 animate-spin text-primary"
                      aria-hidden="true"
                    />
                    <span>Searching your projects...</span>
                  </div>
                ) : isError && !error?.canceled ? (
                  <div
                    role="alert"
                    className="flex flex-col items-center justify-center gap-2 rounded-lg border border-destructive/20 bg-destructive/5 px-4 py-6 text-center"
                  >
                    <AlertCircle
                      className="size-5 text-destructive"
                      aria-hidden="true"
                    />
                    <p className="text-sm font-medium text-foreground">
                      We couldn&apos;t load your projects.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => refetch()}
                      className="mt-1 h-8 gap-1.5 bg-white"
                    >
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                      <span>Retry</span>
                    </Button>
                  </div>
                ) : matchingProjects.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-6 text-center">
                    <div className="flex size-9 items-center justify-center rounded-full bg-secondary text-muted-foreground">
                      <Search className="size-4" aria-hidden="true" />
                    </div>
                    <p className="text-sm font-medium text-foreground">
                      No projects found
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Try a different project name.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleSelectPath('/projects/new')}
                      className="mt-2 h-8 gap-1.5"
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      <span>New Project</span>
                    </Button>
                  </div>
                ) : (
                  <>
                    {matchingProjects.map((project) => (
                      <SearchProjectItem
                        key={project.id || project.name}
                        project={project}
                        onSelect={handleSelectPath}
                      />
                    ))}

                    <CommandItem
                      value="view-all-matching"
                      onSelect={() =>
                        handleSelectPath(
                          `/projects?search=${encodeURIComponent(effectiveDebouncedQuery)}`
                        )
                      }
                      className="mt-1 flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-border text-xs font-medium text-primary data-selected:bg-accent"
                    >
                      <span>View all matching projects</span>
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </CommandItem>
                  </>
                )}
              </CommandGroup>
            </>
          ) : null}

          {/* Empty local hint before typing */}
          {!trimmedInput && filteredQuickActions.length === 0 && filteredNavItems.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              Type a project name to search.
            </div>
          ) : null}
        </CommandList>

        {/* Keyboard navigation hints footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-secondary/40 px-3 py-2 text-[11px] text-muted-foreground">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-card px-1.5 py-0.5 font-medium text-foreground">
                ↑↓
              </kbd>
              Navigate
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-card px-1.5 py-0.5 font-medium text-foreground">
                Enter
              </kbd>
              Select
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-card px-1.5 py-0.5 font-medium text-foreground">
                Esc
              </kbd>
              Close
            </span>
          </div>
          {shouldFetchProjects && isSuccess && data?.pagination?.total > 0 ? (
            <span className="tabular-nums">
              {data.pagination.total}{' '}
              {data.pagination.total === 1 ? 'match' : 'matches'}
            </span>
          ) : null}
        </div>
      </Command>
    </CommandDialog>
  )
}
