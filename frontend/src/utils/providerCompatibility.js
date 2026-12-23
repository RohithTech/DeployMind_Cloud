/**
 * Strict provider compatibility aligned directly with backend deployment controllers:
 * - backend/controllers/render.controller.js (SUPPORTED_RENDER_FRAMEWORKS)
 * - backend/controllers/cloudflare.controller.js (SUPPORTED_CLOUDFLARE_FRAMEWORK_NAMES)
 *
 * NOTE: providerSelector.service.js lists broader framework sets, but the actual
 * deployment controllers reject unsupported frameworks with 400 UNSUPPORTED_FRAMEWORK.
 */

export const RENDER_SUPPORTED_FRAMEWORKS = Object.freeze([
  'HTML/CSS/JS',
  'React + Vite',
  'Create React App',
])

export const CLOUDFLARE_SUPPORTED_FRAMEWORKS = Object.freeze([
  'HTML/CSS/JS',
  'Vanilla Vite',
  'React + Vite',
  'Create React App',
  'Vue + Vite',
])

export const PROVIDER_DEFINITIONS = Object.freeze([
  {
    id: 'cloudflare',
    name: 'Cloudflare Pages',
    hostingType: 'Static Site',
    description:
      'Deploys static frontends directly from your GitHub repository using Cloudflare Pages.',
    supportedFrameworks: CLOUDFLARE_SUPPORTED_FRAMEWORKS,
  },
  {
    id: 'render',
    name: 'Render',
    hostingType: 'Static Site',
    description:
      'Creates a Render Static Site connected to your GitHub repository with manual deploys.',
    supportedFrameworks: RENDER_SUPPORTED_FRAMEWORKS,
  },
])

const isNoBuildCommand = (value) =>
  !value || /^none(?:\s+required)?$/i.test(String(value).trim())

export const UNSUPPORTED_TECHNOLOGY_MESSAGE =
  'We recognised your project, but publishing is not available for this technology yet.'

export const evaluateProviderCompatibility = (project) => {
  const framework =
    typeof project?.detectedFramework === 'string' &&
    project.detectedFramework.trim()
      ? project.detectedFramework.trim()
      : typeof project?.framework === 'string' && project.framework.trim()
        ? project.framework.trim()
        : null

  const backendCompat =
    project?.compatibility && typeof project.compatibility === 'object'
      ? project.compatibility
      : null
  const backendMap =
    backendCompat?.providerCompatibility &&
    typeof backendCompat.providerCompatibility === 'object'
      ? backendCompat.providerCompatibility
      : project?.providerCompatibility &&
          typeof project.providerCompatibility === 'object'
        ? project.providerCompatibility
        : null

  const providers = PROVIDER_DEFINITIONS.map((def) => {
    const backendEntry = backendMap?.[def.id]
    const supported =
      backendEntry && typeof backendEntry.supported === 'boolean'
        ? Boolean(backendEntry.supported && backendEntry.adapterImplemented !== false)
        : Boolean(framework && def.supportedFrameworks.includes(framework))

    let reason = null
    if (!supported) {
      if (typeof backendEntry?.reason === 'string' && backendEntry.reason.trim()) {
        reason = backendEntry.reason.trim()
      } else if (!framework) {
        reason =
          'Stored framework metadata is missing on this project. Cannot determine compatibility.'
      } else {
        reason = `${def.name} currently supports only: ${def.supportedFrameworks.join(', ')}. "${framework}" is not supported by this adapter.`
      }
    }

    return {
      ...def,
      supported,
      reason,
      isLinkedAlready:
        def.id === 'render'
          ? Boolean(project?.providers?.render?.serviceId)
          : Boolean(project?.providers?.cloudflare?.projectName),
    }
  })

  const supportedIds = providers.filter((p) => p.supported).map((p) => p.id)

  const backendRec =
    typeof backendCompat?.recommendedProvider === 'string'
      ? backendCompat.recommendedProvider
      : typeof project?.recommendedProvider === 'string'
        ? project.recommendedProvider
        : null

  const recommendedProviderId =
    backendRec && supportedIds.includes(backendRec)
      ? backendRec
      : supportedIds.includes('cloudflare')
        ? 'cloudflare'
        : supportedIds[0] || null

  const autoSelectedProviderId =
    supportedIds.length === 1 ? supportedIds[0] : null

  const recognizedButUnsupported = Boolean(
    framework && supportedIds.length === 0
  )

  return {
    framework,
    providers,
    supportedIds,
    recommendedProviderId,
    autoSelectedProviderId,
    recognizedButUnsupported,
    unsupportedMessage: recognizedButUnsupported
      ? backendCompat?.message || UNSUPPORTED_TECHNOLOGY_MESSAGE
      : null,
    source: backendMap ? 'backend' : 'fallback',
  }
}

/**
 * Evaluates deployment readiness purely from saved MongoDB project metadata.
 * Never claims external provider credentials or private repository access are
 * verified without a real backend check.
 */
export const evaluateDeploymentReadiness = (project, selectedProviderId) => {
  if (!project || typeof project !== 'object') {
    return {
      checks: [
        {
          id: 'project-exists',
          label: 'Project exists',
          status: 'fail',
          message: 'Project record could not be loaded.',
        },
      ],
      hasBlockers: true,
      missingFramework: false,
    }
  }

  const checks = []
  const framework =
    typeof project.detectedFramework === 'string' &&
    project.detectedFramework.trim()
      ? project.detectedFramework.trim()
      : null
  const isStaticHtml = framework === 'HTML/CSS/JS'
  const gh = project.github || null
  const cfg = project.buildConfig || {}

  // 1. Project exists
  checks.push({
    id: 'project-exists',
    label: 'Project exists',
    status: 'pass',
    message: 'Saved project record loaded from MongoDB.',
  })

  // 2. Project is active
  if (project.status === 'active') {
    checks.push({
      id: 'project-active',
      label: 'Project is active',
      status: 'pass',
      message: 'Project lifecycle status is active and ready for review.',
    })
  } else {
    checks.push({
      id: 'project-active',
      label: 'Project is active',
      status: 'fail',
      message:
        project.status === 'archived'
          ? 'Archived projects cannot be deployed. Restore the project first.'
          : project.status === 'upload_failed' || project.status === 'repo_created'
            ? `Source code upload is incomplete (status: ${project.status}).`
            : `Project status "${project.status || 'unknown'}" is not eligible for deployment.`,
    })
  }

  // 3. GitHub repository linked
  const hasRepoUrl = Boolean(gh?.repositoryUrl && gh?.name)
  const hasRepoOwner = Boolean(gh?.owner)
  if (hasRepoUrl && (selectedProviderId !== 'cloudflare' || hasRepoOwner)) {
    checks.push({
      id: 'github-linked',
      label: 'GitHub repository linked',
      status: 'pass',
      message: gh.owner ? `${gh.owner}/${gh.name}` : gh.name,
    })
  } else if (hasRepoUrl && !hasRepoOwner && selectedProviderId === 'cloudflare') {
    checks.push({
      id: 'github-linked',
      label: 'GitHub repository linked',
      status: 'fail',
      message: 'Cloudflare Pages requires github.owner metadata on the project record.',
    })
  } else {
    checks.push({
      id: 'github-linked',
      label: 'GitHub repository linked',
      status: 'fail',
      message: 'No GitHub repository is linked to this project yet.',
    })
  }

  // 4. Repository ID available
  checks.push({
    id: 'repo-id',
    label: 'Repository ID available',
    status:
      Number.isInteger(gh?.repositoryId) && gh.repositoryId > 0
        ? 'pass'
        : 'fail',
    message:
      Number.isInteger(gh?.repositoryId) && gh.repositoryId > 0
        ? `ID: ${gh.repositoryId}`
        : 'Missing GitHub repository ID metadata.',
  })

  // 5. Commit SHA available
  checks.push({
    id: 'commit-sha',
    label: 'Commit SHA available',
    status: gh?.lastCommitSha ? 'pass' : 'fail',
    message: gh?.lastCommitSha
      ? `Latest commit: ${String(gh.lastCommitSha).slice(0, 7)}`
      : 'No source commit SHA recorded. Complete the upload before deploying.',
  })

  // 6. Framework detected (stored in MongoDB)
  checks.push({
    id: 'framework-detected',
    label: 'Framework detected',
    status: framework ? 'pass' : 'fail',
    message: framework
      ? framework
      : 'Missing stored detectedFramework in MongoDB (e.g. if upload deterministic extraction did not match an AI-detected stack).',
  })

  // 7. Build configuration available
  const hasAnyConfig = Boolean(
    isStaticHtml ||
      cfg.buildCommand ||
      cfg.outputDir ||
      cfg.rootDirectory ||
      cfg.packageManager
  )
  checks.push({
    id: 'build-config',
    label: 'Build configuration available',
    status: framework && hasAnyConfig ? 'pass' : 'fail',
    message: !framework
      ? 'Framework must be stored before build configuration can be validated.'
      : isStaticHtml
        ? 'Static HTML/CSS/JS requires no build command.'
        : hasAnyConfig
          ? 'Stored buildConfig metadata is present.'
          : 'No build configuration is stored on this project.',
  })

  // 8. Required output directory
  const effectiveOutputDir =
    typeof cfg.outputDir === 'string' && cfg.outputDir.trim()
      ? cfg.outputDir.trim()
      : isStaticHtml
        ? '.'
        : ''
  const outputValidForCf =
    selectedProviderId !== 'cloudflare' ||
    isStaticHtml ||
    (Boolean(effectiveOutputDir) && effectiveOutputDir !== '.')

  checks.push({
    id: 'output-dir',
    label: 'Required output directory available',
    status: effectiveOutputDir && outputValidForCf ? 'pass' : 'fail',
    message: !effectiveOutputDir
      ? 'Missing outputDir in project buildConfig.'
      : !outputValidForCf
        ? 'Cloudflare Pages requires a non-root output directory (e.g. dist or build) for this framework.'
        : `Output directory: ${effectiveOutputDir}`,
  })

  // 9. Required build commands
  if (isStaticHtml) {
    checks.push({
      id: 'build-command',
      label: 'Required build commands available',
      status: 'pass',
      message: 'No build command required for static HTML/CSS/JS.',
    })
  } else {
    const hasBuildCmd = !isNoBuildCommand(cfg.buildCommand)
    checks.push({
      id: 'build-command',
      label: 'Required build commands available',
      status: hasBuildCmd ? 'pass' : 'fail',
      message: hasBuildCmd
        ? `Build command: ${cfg.buildCommand}`
        : 'Missing buildCommand in project buildConfig.',
    })
  }

  // 10. Selected provider compatibility
  const compat = evaluateProviderCompatibility(project)
  const chosenProvider = compat.providers.find(
    (p) => p.id === selectedProviderId
  )
  checks.push({
    id: 'provider-compatibility',
    label: 'Selected provider supports framework',
    status: chosenProvider?.supported ? 'pass' : 'fail',
    message: chosenProvider
      ? chosenProvider.supported
        ? `${chosenProvider.name} adapter supports ${framework}.`
        : chosenProvider.reason
      : 'Select a compatible hosting provider.',
  })

  // 11. External repository access & provider authorization (unverified in Phase 9D)
  checks.push({
    id: 'repo-access',
    label: 'Repository access & provider authorization',
    status: 'warn',
    message:
      project.visibility === 'private'
        ? 'Private repository access and provider GitHub authorization are verified only when deploying. Repository visibility will never be changed automatically.'
        : 'External provider credentials and GitHub repository accessibility are not checked during this preview step.',
  })

  const hasBlockers = checks.some((check) => check.status === 'fail')

  return {
    checks,
    hasBlockers,
    missingFramework: !framework,
  }
}
