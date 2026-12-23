import { format, formatDistanceToNow, isValid, parseISO } from 'date-fns'
import {
  Code2,
  FileCode2,
  Globe,
  Layers,
  Server,
} from 'lucide-react'

export const DEFAULT_PROJECTS_PAGE_SIZE = 10

export const SORT_OPTIONS = [
  {
    value: 'updated_desc',
    label: 'Recently updated',
    sortBy: 'updatedAt',
    sortOrder: 'desc',
  },
  {
    value: 'created_desc',
    label: 'Recently created',
    sortBy: 'createdAt',
    sortOrder: 'desc',
  },
  {
    value: 'created_asc',
    label: 'Oldest first',
    sortBy: 'createdAt',
    sortOrder: 'asc',
  },
  {
    value: 'name_asc',
    label: 'Name A–Z',
    sortBy: 'name',
    sortOrder: 'asc',
  },
  {
    value: 'name_desc',
    label: 'Name Z–A',
    sortBy: 'name',
    sortOrder: 'desc',
  },
]

export const DEFAULT_SORT_VALUE = 'updated_desc'

export const getSortOptionByValue = (value) =>
  SORT_OPTIONS.find((opt) => opt.value === value) ?? SORT_OPTIONS[0]

// Exact framework names emitted by backend/services/rule-based/frameworkRules.registry.js
export const FRAMEWORK_FILTER_GROUPS = [
  {
    label: 'Static websites',
    options: ['HTML/CSS/JS'],
  },
  {
    label: 'Frontend frameworks',
    options: [
      'React + Vite',
      'Create React App',
      'Vue + Vite',
      'Next.js',
      'Nuxt.js',
      'SvelteKit',
      'Svelte',
      'Angular',
      'Astro',
      'Vanilla Vite',
    ],
  },
  {
    label: 'Backend frameworks',
    options: [
      'Express.js',
      'Fastify',
      'NestJS',
      'Node.js',
      'Django',
      'FastAPI',
      'Flask',
      'Spring Boot',
    ],
  },
]

export const FRAMEWORK_FILTER_OPTIONS = FRAMEWORK_FILTER_GROUPS.flatMap(
  (group) => group.options
)

// Exact non-deleted project lifecycle statuses from backend/models/project.model.js
export const PROJECT_LIFECYCLE_STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'repo_created', label: 'Repository created' },
  { value: 'upload_failed', label: 'Upload failed' },
  { value: 'archived', label: 'Archived' },
]

export const getLifecycleStatusLabel = (status) => {
  const normalized = typeof status === 'string' ? status.trim().toLowerCase() : ''
  const match = PROJECT_LIFECYCLE_STATUS_OPTIONS.find(
    (opt) => opt.value === normalized
  )
  return match ? match.label : '—'
}

/**
 * Determines whether a project can navigate to the Deploy configuration screen
 * and provides beginner-friendly reason copy when unavailable.
 */
export const getProjectDeployEligibility = (project) => {
  if (!project?.id) {
    return {
      canDeploy: false,
      label: 'Unavailable',
      reason: 'Missing project identifier.',
    }
  }

  const lifecycle =
    typeof project.lifecycleStatus === 'string'
      ? project.lifecycleStatus.toLowerCase()
      : ''

  if (lifecycle === 'archived') {
    return {
      canDeploy: false,
      label: 'Archived',
      reason: 'Archived projects cannot be deployed.',
    }
  }

  if (lifecycle === 'upload_failed' || lifecycle === 'repo_created') {
    return {
      canDeploy: false,
      label: 'Upload incomplete',
      reason: 'Finish uploading your project before deploying.',
    }
  }

  return {
    canDeploy: true,
    label: 'Deploy',
    reason: null,
  }
}

export const isSafeHttpUrl = (value) => {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

export const getSafeHttpUrl = (value) => {
  if (!isSafeHttpUrl(value)) return null
  return value.trim()
}

export const parseDateValue = (value) => {
  if (!value) return null
  const date = typeof value === 'string' ? parseISO(value) : new Date(value)
  return isValid(date) ? date : null
}

export const formatRelativeDate = (value) => {
  const date = parseDateValue(value)
  if (!date) return '—'
  return formatDistanceToNow(date, { addSuffix: true })
}

export const formatExactDateTime = (value) => {
  const date = parseDateValue(value)
  if (!date) return null
  return format(date, 'MMM d, yyyy, h:mm a')
}

export const getFrameworkVisual = (framework) => {
  const name = typeof framework === 'string' ? framework.toLowerCase() : ''

  if (
    name.includes('react') ||
    name.includes('vue') ||
    name.includes('angular') ||
    name.includes('svelte') ||
    name.includes('next') ||
    name.includes('nuxt') ||
    name.includes('astro') ||
    name.includes('vite')
  ) {
    return {
      icon: Code2,
      containerClassName: 'bg-accent text-primary',
    }
  }

  if (name.includes('html')) {
    return {
      icon: Globe,
      containerClassName: 'bg-sky-50 text-sky-700',
    }
  }

  if (
    name.includes('express') ||
    name.includes('fastify') ||
    name.includes('nest') ||
    name.includes('node') ||
    name.includes('django') ||
    name.includes('flask') ||
    name.includes('fastapi') ||
    name.includes('spring')
  ) {
    return {
      icon: Server,
      containerClassName: 'bg-slate-100 text-slate-700',
    }
  }

  if (!name) {
    return {
      icon: FileCode2,
      containerClassName: 'bg-secondary text-muted-foreground',
    }
  }

  return {
    icon: Layers,
    containerClassName: 'bg-accent text-primary',
  }
}

export const formatDisplayHost = (url) => {
  const safe = getSafeHttpUrl(url)
  if (!safe) return null
  try {
    const parsed = new URL(safe)
    const path = parsed.pathname === '/' ? '' : parsed.pathname
    return `${parsed.host}${path}`
  } catch {
    return null
  }
}
