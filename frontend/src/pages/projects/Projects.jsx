import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { motion, useReducedMotion } from 'motion/react'
import { toast } from 'sonner'
import { DeleteProjectDialog } from '@/components/projects/DeleteProjectDialog'
import { EditProjectDialog } from '@/components/projects/EditProjectDialog'
import { ProjectCard, ProjectCardSkeleton } from '@/components/projects/ProjectCard'
import { ProjectFilters } from '@/components/projects/ProjectFilters'
import { ProjectPagination } from '@/components/projects/ProjectPagination'
import { ProjectsEmptyState } from '@/components/projects/ProjectsEmptyState'
import { ProjectsHeader } from '@/components/projects/ProjectsHeader'
import { ProjectsTable, ProjectsTableSkeleton } from '@/components/projects/ProjectsTable'
import { RestoreProjectDialog } from '@/components/projects/RestoreProjectDialog'
import { useAuth } from '@/hooks/useAuth'
import { useProjects } from '@/hooks/useProjects'
import { useNotificationStore } from '@/store/notificationStore'
import {
  mapProjectForDashboard,
  pinProject,
  unpinProject,
} from '@/services/project.service'
import {
  DEFAULT_PROJECTS_PAGE_SIZE,
  DEFAULT_SORT_VALUE,
  FRAMEWORK_FILTER_OPTIONS,
  getSortOptionByValue,
  PROJECT_LIFECYCLE_STATUS_OPTIONS,
} from '@/utils/projectFormat'

const ALLOWED_STATUS_VALUES = new Set(
  PROJECT_LIFECYCLE_STATUS_OPTIONS.map((opt) => opt.value)
)
const ALLOWED_FRAMEWORKS = new Set(FRAMEWORK_FILTER_OPTIONS)

const parsePositivePage = (raw) => {
  const num = Number(raw)
  return Number.isInteger(num) && num >= 1 && num <= 10000 ? num : 1
}

export const Projects = () => {
  const prefersReducedMotion = useReducedMotion()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const [editingProject, setEditingProject] = useState(null)
  const [restoringProject, setRestoringProject] = useState(null)
  const [deletingProject, setDeletingProject] = useState(null)
  const [pinningProjectId, setPinningProjectId] = useState(null)
  const pinLockRef = useRef(false)

  const urlPage = parsePositivePage(searchParams.get('page'))
  const urlSearch = (searchParams.get('search') || '').trim().slice(0, 100)
  const rawFramework = (searchParams.get('framework') || '').trim()
  const urlFramework = ALLOWED_FRAMEWORKS.has(rawFramework) ? rawFramework : ''
  const rawStatus = (searchParams.get('status') || '').trim().toLowerCase()
  const urlStatus =
    rawStatus !== 'archived' && ALLOWED_STATUS_VALUES.has(rawStatus)
      ? rawStatus
      : ''
  const urlSortValue = getSortOptionByValue(searchParams.get('sort')).value
  const sortOption = getSortOptionByValue(urlSortValue)
  const rawView = (searchParams.get('view') || '').trim().toLowerCase()
  const viewMode = rawView === 'grid' ? 'grid' : 'table'

  const [searchInput, setSearchInput] = useState(urlSearch)
  const [lastSyncedUrlSearch, setLastSyncedUrlSearch] = useState(urlSearch)

  // Keep input synced when URL changes externally (e.g. Back/Forward navigation)
  if (urlSearch !== lastSyncedUrlSearch) {
    setLastSyncedUrlSearch(urlSearch)
    setSearchInput(urlSearch)
  }

  const updateUrlParams = useCallback(
    (updates, { replace = false } = {}) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          for (const [key, value] of Object.entries(updates)) {
            if (
              value === undefined ||
              value === null ||
              value === '' ||
              (key === 'page' && value === 1) ||
              (key === 'sort' && value === DEFAULT_SORT_VALUE)
            ) {
              next.delete(key)
            } else {
              next.set(key, String(value))
            }
          }
          return next
        },
        { replace }
      )
    },
    [setSearchParams]
  )

  // Debounce search input (~300ms) and reset pagination to page 1
  useEffect(() => {
    const trimmed = searchInput.trim().slice(0, 100)
    if (trimmed === urlSearch) return undefined

    const timer = window.setTimeout(() => {
      updateUrlParams({ search: trimmed, page: 1 }, { replace: true })
    }, 300)

    return () => window.clearTimeout(timer)
  }, [searchInput, urlSearch, updateUrlParams])

  const queryParams = {
    page: urlPage,
    limit: DEFAULT_PROJECTS_PAGE_SIZE,
    pinFirst: true,
    sortBy: sortOption.sortBy,
    sortOrder: sortOption.sortOrder,
    ...(urlSearch ? { search: urlSearch } : {}),
    ...(urlFramework ? { framework: urlFramework } : {}),
    ...(urlStatus ? { status: urlStatus } : {}),
  }

  const {
    data,
    isLoading,
    isFetching,
    isError,
    isSuccess,
    error,
    refetch,
  } = useProjects(queryParams)

  const hasActiveFilters = Boolean(urlSearch || urlFramework || urlStatus)

  const handleSortChange = (value) => {
    updateUrlParams({ sort: value, page: 1 })
  }

  const handleFrameworkChange = (value) => {
    updateUrlParams({ framework: value, page: 1 })
  }

  const handleStatusChange = (value) => {
    updateUrlParams({ status: value, page: 1 })
  }

  const handlePageChange = (nextPage) => {
    updateUrlParams({ page: nextPage })
  }

  const handleClearFilters = () => {
    setSearchInput('')
    setLastSyncedUrlSearch('')
    updateUrlParams({
      search: '',
      framework: '',
      status: '',
      page: 1,
    })
  }

  const handleViewModeChange = (nextMode) => {
    updateUrlParams({ view: nextMode === 'grid' ? 'grid' : '' }, { replace: true })
  }

  const userId = user?.id ?? null

  const handleProjectUpdated = useCallback(
    async (updatedProject) => {
      if (updatedProject?.id) {
        queryClient.setQueryData(
          ['projects', userId, 'detail', String(updatedProject.id)],
          updatedProject
        )
      }
      // Invalidates Projects list, Dashboard recent projects, and Global Search queries for this user
      await queryClient.invalidateQueries({
        queryKey: ['projects', userId],
      })
    },
    [queryClient, userId]
  )

  const handleTogglePin = useCallback(
    async (project) => {
      if (!project?.id || pinLockRef.current) return
      pinLockRef.current = true
      setPinningProjectId(project.id)
      const currentlyPinned = Boolean(project.isPinned)

      try {
        const updated = currentlyPinned
          ? await unpinProject(project.id)
          : await pinProject(project.id)
        queryClient.setQueryData(
          ['projects', userId, 'detail', String(updated.id)],
          updated
        )
        await queryClient.invalidateQueries({
          queryKey: ['projects', userId],
        })
        toast.dismiss()
        toast.success(currentlyPinned ? 'Project unpinned' : 'Project pinned')
      } catch (err) {
        if (err?.canceled) return
        toast.dismiss()
        toast.error(
          currentlyPinned ? 'Could not unpin project' : 'Could not pin project',
          { description: err?.message || 'Please try again.' }
        )
      } finally {
        pinLockRef.current = false
        setPinningProjectId(null)
      }
    },
    [queryClient, userId]
  )

  const handleProjectRestored = useCallback(
    async (updatedProject) => {
      if (updatedProject?.id) {
        queryClient.setQueryData(
          ['projects', userId, 'detail', String(updatedProject.id)],
          updatedProject
        )
      }
      const currentItemsCount = isSuccess ? data.projects.length : 0
      if (currentItemsCount === 1 && urlPage > 1) {
        updateUrlParams({ page: urlPage - 1 }, { replace: true })
      }
      await queryClient.invalidateQueries({
        queryKey: ['projects', userId],
      })
    },
    [queryClient, userId, isSuccess, data, urlPage, updateUrlParams]
  )

  const handleProjectDeleted = useCallback(
    async (deleteResult) => {
      const deletedId = deleteResult?.projectId
        ? String(deleteResult.projectId)
        : deleteResult?.project?.id
          ? String(deleteResult.project.id)
          : null

      if (deletedId) {
        await Promise.all([
          queryClient.cancelQueries({
            queryKey: ['deployments', userId, deletedId],
          }),
          queryClient.cancelQueries({
            queryKey: ['deployment-logs', userId, deletedId],
          }),
          queryClient.cancelQueries({
            queryKey: ['project-versions', userId, deletedId],
          }),
          queryClient.cancelQueries({
            queryKey: ['project-version', userId, deletedId],
          }),
        ])
        queryClient.removeQueries({
          queryKey: ['deployments', userId, deletedId],
        })
        queryClient.removeQueries({
          queryKey: ['deployment-logs', userId, deletedId],
        })
        queryClient.removeQueries({
          queryKey: ['project-versions', userId, deletedId],
        })
        queryClient.removeQueries({
          queryKey: ['project-version', userId, deletedId],
        })
        queryClient.removeQueries({
          queryKey: ['projects', userId, 'detail', deletedId],
        })
        useNotificationStore.getState().neutralizeProjectLinks(deletedId)
      }

      const currentItemsCount = isSuccess ? data.projects.length : 0
      if (currentItemsCount === 1 && urlPage > 1) {
        updateUrlParams({ page: urlPage - 1 }, { replace: true })
      }

      // Invalidates Projects list, Dashboard recent projects (including zero-project onboarding), and Global Search
      await queryClient.invalidateQueries({
        queryKey: ['projects', userId],
      })
    },
    [queryClient, userId, isSuccess, data, urlPage, updateUrlParams]
  )

  const handlePartialCleanup = useCallback(
    async (cleanupResult) => {
      const projectId = cleanupResult?.projectId ? String(cleanupResult.projectId) : null
      await queryClient.invalidateQueries({
        queryKey: ['projects', userId],
      })
      if (projectId) {
        await queryClient.invalidateQueries({
          queryKey: ['projects', userId, 'detail', projectId],
        })
        queryClient.removeQueries({
          queryKey: ['deployments', userId, projectId],
        })
        queryClient.removeQueries({
          queryKey: ['deployment-logs', userId, projectId],
        })
      }
    },
    [queryClient, userId]
  )

  const handleUncertainDeleteOutcome = useCallback(
    async (projectId) => {
      await queryClient.invalidateQueries({
        queryKey: ['projects', userId],
      })
      if (projectId) {
        await queryClient.invalidateQueries({
          queryKey: ['projects', userId, 'detail', String(projectId)],
        })
      }
    },
    [queryClient, userId]
  )

  // Redirect out-of-range page bookmarks (e.g. ?page=99) to the last valid page
  const totalPages = isSuccess ? data.pagination.totalPages : 0
  const hasProjectsOnOtherPages = isSuccess && data.pagination.total > 0
  useEffect(() => {
    if (
      hasProjectsOnOtherPages &&
      data.projects.length === 0 &&
      totalPages >= 1 &&
      urlPage > totalPages
    ) {
      updateUrlParams({ page: totalPages }, { replace: true })
    }
  }, [hasProjectsOnOtherPages, data, totalPages, urlPage, updateUrlParams])

  const errorMessage =
    isError && !error?.canceled
      ? error?.message || 'Unable to load projects.'
      : null
  const isAuthError =
    isError && (error?.status === 401 || error?.status === 403)
  const canRetry = Boolean(errorMessage && !isAuthError)

  const mappedProjects = isSuccess
    ? data.projects.map(mapProjectForDashboard).filter(Boolean)
    : []
  const pagination = isSuccess ? data.pagination : null
  const totalCount = pagination?.total

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }
      }
      className="mx-auto w-full max-w-[1440px] space-y-5"
    >
      <ProjectsHeader onRefresh={() => refetch()} isRefreshing={isFetching} />

      <ProjectFilters
        searchValue={searchInput}
        onSearchChange={setSearchInput}
        sortValue={urlSortValue}
        onSortChange={handleSortChange}
        frameworkValue={urlFramework}
        onFrameworkChange={handleFrameworkChange}
        statusValue={urlStatus}
        onStatusChange={handleStatusChange}
        showStatusFilter
        totalCount={totalCount}
        isLoading={isLoading}
        hasActiveFilters={hasActiveFilters}
        onClearFilters={handleClearFilters}
        viewMode={viewMode}
        onViewModeChange={handleViewModeChange}
      />

      {isLoading ? (
        <>
          <div className="hidden overflow-hidden rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)] xl:block">
            <ProjectsTableSkeleton rows={5} />
          </div>
          <div
            role="status"
            aria-live="polite"
            className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:hidden"
          >
            <span className="sr-only">Loading projects</span>
            <ProjectCardSkeleton />
            <ProjectCardSkeleton />
            <ProjectCardSkeleton />
            <ProjectCardSkeleton />
          </div>
        </>
      ) : errorMessage ? (
        <ProjectsEmptyState
          variant="error"
          errorMessage={errorMessage}
          onRetry={canRetry ? () => refetch() : undefined}
        />
      ) : mappedProjects.length === 0 ? (
        <ProjectsEmptyState
          variant={hasActiveFilters ? 'filtered' : 'empty'}
          onClearFilters={hasActiveFilters ? handleClearFilters : undefined}
        />
      ) : (
        <>
          {viewMode === 'table' ? (
            <>
              {/* Wide desktop table */}
              <div className="hidden overflow-hidden rounded-xl border border-border bg-card shadow-sm xl:block">
                <ProjectsTable
                  projects={mappedProjects}
                  onEditProject={setEditingProject}
                  onTogglePin={handleTogglePin}
                  pinningProjectId={pinningProjectId}
                  onRestoreProject={setRestoringProject}
                  onDeleteProject={setDeletingProject}
                />
                <ProjectPagination
                  pagination={pagination}
                  onPageChange={handlePageChange}
                  disabled={isFetching}
                />
              </div>

              {/* Mobile & tablet responsive cards + pagination */}
              <div className="space-y-3 xl:hidden">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {mappedProjects.map((project, index) => (
                    <ProjectCard
                      key={project.id ?? project.name ?? `project-card-${index}`}
                      project={project}
                      onEditProject={setEditingProject}
                      onTogglePin={handleTogglePin}
                      pinningProjectId={pinningProjectId}
                      onRestoreProject={setRestoringProject}
                      onDeleteProject={setDeletingProject}
                    />
                  ))}
                </div>

                <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
                  <ProjectPagination
                    pagination={pagination}
                    onPageChange={handlePageChange}
                    disabled={isFetching}
                  />
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
                {mappedProjects.map((project, index) => (
                  <ProjectCard
                    key={project.id ?? project.name ?? `project-grid-${index}`}
                    project={project}
                    onEditProject={setEditingProject}
                    onTogglePin={handleTogglePin}
                    pinningProjectId={pinningProjectId}
                    onRestoreProject={setRestoringProject}
                    onDeleteProject={setDeletingProject}
                  />
                ))}
              </div>

              <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
                <ProjectPagination
                  pagination={pagination}
                  onPageChange={handlePageChange}
                  disabled={isFetching}
                />
              </div>
            </div>
          )}
        </>
      )}

      <EditProjectDialog
        project={editingProject}
        open={Boolean(editingProject)}
        onOpenChange={(open) => {
          if (!open) setEditingProject(null)
        }}
        onUpdated={handleProjectUpdated}
      />

      <RestoreProjectDialog
        project={restoringProject}
        open={Boolean(restoringProject)}
        onOpenChange={(open) => {
          if (!open) setRestoringProject(null)
        }}
        onRestored={handleProjectRestored}
      />

      <DeleteProjectDialog
        project={deletingProject}
        open={Boolean(deletingProject)}
        onOpenChange={(open) => {
          if (!open) setDeletingProject(null)
        }}
        onDeleted={handleProjectDeleted}
        onPartialCleanup={handlePartialCleanup}
        onUncertainOutcome={handleUncertainDeleteOutcome}
      />
    </motion.div>
  )
}
