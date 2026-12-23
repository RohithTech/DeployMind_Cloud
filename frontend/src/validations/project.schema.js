import { z } from 'zod'

// Matches backend/utils/fileValidator.js isValidRepoName() required by POST /api/projects/upload
const REPO_SAFE_NAME_REGEX = /^[a-zA-Z0-9._-]{1,100}$/
// Matches backend/utils/projectValidation.utils.js validateProjectNameAndSlug() for PATCH /api/projects/:id
const PROJECT_DISPLAY_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,99}$/
const PROJECT_SLUG_FORMAT_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/
const ALLOWED_PACKAGE_MANAGERS = ['npm', 'yarn', 'pnpm', 'bun', 'none']

export const PROJECT_DESCRIPTION_MAX_LENGTH = 500

const normalizeSlugPreview = (rawName) =>
  String(rawName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(/-+$/g, '')

export const newProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Project name is required.')
    .max(100, 'Project name must not exceed 100 characters.')
    .refine(
      (value) => value !== '.' && value !== '..',
      'Project name cannot be "." or "..".'
    )
    .refine(
      (value) => !value.toLowerCase().endsWith('.git'),
      'Project name cannot end with ".git".'
    )
    .refine(
      (value) => REPO_SAFE_NAME_REGEX.test(value),
      'Use only letters, numbers, dots (.), underscores (_), or hyphens (-). Spaces are not allowed.'
    ),
  visibility: z.enum(['private', 'public'], {
    error: 'Select either Private or Public visibility.',
  }),
})

const hasControlChars = (value) => /[\0\r\n]/.test(value)

const hasDangerousCommandPattern = (value) =>
  /[;|`<>]|\$\(|&&\s*rm\b|\b(?:curl|wget|powershell|cmd\.exe|nc|bash\s+-i|sh\s+-c)\b/i.test(
    value
  )

const safeRelativePathSchema = z
  .string()
  .trim()
  .max(256, 'Path must not exceed 256 characters.')
  .refine(
    (value) => !value || (!/[\0\r\n\\]/.test(value) && !value.startsWith('/') && !value.split('/').includes('..')),
    'Must be a relative path without "..", backslashes, or a leading "/".'
  )

const safeCommandSchema = z
  .string()
  .trim()
  .max(256, 'Command must not exceed 256 characters.')
  .refine(
    (value) => !value || !hasControlChars(value),
    'Command contains invalid control characters.'
  )
  .refine(
    (value) => !value || !hasDangerousCommandPattern(value),
    'Command contains unsupported or unsafe shell syntax.'
  )

export const projectDescriptionSchema = z
  .string()
  .trim()
  .max(
    PROJECT_DESCRIPTION_MAX_LENGTH,
    `Description must not exceed ${PROJECT_DESCRIPTION_MAX_LENGTH} characters.`
  )
  .refine(
    (value) => !value || !/\0/.test(value),
    'Description contains invalid characters.'
  )

// Matches backend/utils/projectValidation.utils.js validateUpdateProjectInput() for name & description
export const projectUpdateSchema = z.object({
  name: z
    .string()
    .refine(
      (value) => !/[\0\r\n]/.test(value),
      'Project name contains invalid control characters.'
    )
    .transform((value) => value.trim())
    .refine((value) => value.length >= 1, 'Project name is required.')
    .refine(
      (value) => value.length <= 100,
      'Project name must not exceed 100 characters.'
    )
    .refine(
      (value) =>
        value !== '.' &&
        value !== '..' &&
        !value.toLowerCase().endsWith('.git'),
      'Project name cannot be ".", ".." or end with ".git".'
    )
    .refine(
      (value) => PROJECT_DISPLAY_NAME_REGEX.test(value),
      'Project name must start with a letter or number and use only letters, numbers, spaces, dots (.), underscores (_), or hyphens (-).'
    )
    .refine(
      (value) => PROJECT_SLUG_FORMAT_REGEX.test(normalizeSlugPreview(value)),
      'Project name cannot be converted into a valid project slug.'
    ),
  description: projectDescriptionSchema,
})

export const buildConfigSchema = z.object({
  packageManager: z
    .string()
    .trim()
    .refine(
      (value) => !value || ALLOWED_PACKAGE_MANAGERS.includes(value),
      'Select a valid package manager.'
    ),
  rootDirectory: safeRelativePathSchema,
  installCommand: safeCommandSchema,
  buildCommand: safeCommandSchema,
  startCommand: safeCommandSchema,
  outputDir: safeRelativePathSchema,
  runtimeVersion: z
    .string()
    .trim()
    .max(64, 'Runtime version must not exceed 64 characters.')
    .refine(
      (value) => !value || !hasControlChars(value),
      'Runtime version contains invalid characters.'
    ),
})

export const PACKAGE_MANAGER_OPTIONS = [
  { value: '', label: 'Auto / Not specified' },
  { value: 'npm', label: 'npm' },
  { value: 'yarn', label: 'yarn' },
  { value: 'pnpm', label: 'pnpm' },
  { value: 'bun', label: 'bun' },
  { value: 'none', label: 'None' },
]
