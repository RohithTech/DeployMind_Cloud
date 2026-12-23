/**
 * Maps verified deployment failure modes, normalized backend statuses, and
 * error codes into beginner-friendly explanations and practical recovery steps.
 * Never invents root causes as confirmed facts and never exposes secrets.
 */

const buildRateLimitMessage = (error) => {
  const seconds =
    typeof error?.retryAfterSeconds === 'number' &&
    Number.isFinite(error.retryAfterSeconds) &&
    error.retryAfterSeconds > 0
      ? Math.ceil(error.retryAfterSeconds)
      : null

  if (seconds) {
    return `Too many requests were sent in a short time. Please wait about ${seconds} ${seconds === 1 ? 'second' : 'seconds'} before trying again.`
  }
  return 'Too many requests were sent in a short time. Please wait a moment before checking status or trying again.'
}

export const getDeploymentGuidance = (mode, deployment = null, error = null) => {
  const status = error?.status
  const code = String(error?.code || '').toUpperCase()
  const deployStatus = String(deployment?.status || '').toLowerCase()

  if (mode === 'uncertain') {
    return {
      category: 'Status uncertain',
      heading: 'Your deployment status is uncertain',
      explanation:
        'A connection issue interrupted our request, so the hosting platform may have already started publishing your website. Check status before trying again.',
      steps: [
        'Use Check Status Again to confirm whether the deployment is running.',
        'Avoid submitting another deployment right away to prevent duplicates.',
        'Check your project in View My Projects if the issue continues.',
      ],
    }
  }

  if (mode === 'monitoring_unavailable') {
    return {
      category: 'Monitoring unavailable',
      heading: 'We cannot check progress right now',
      explanation:
        'Your website may still be publishing on the hosting platform. Losing progress updates does not mean the deployment failed.',
      steps: [
        'Wait a moment and select Check Status Again.',
        'Do not start another deployment while this one may still be running.',
        'Check your hosting provider dashboard if updates remain unavailable.',
      ],
    }
  }

  if (
    status === 429 ||
    code.includes('RATE_LIMIT')
  ) {
    return {
      category: 'Rate limit reached',
      heading: 'Please wait a moment before trying again',
      explanation: buildRateLimitMessage(error),
      steps: [
        'Wait until the cooldown period passes.',
        'Use Check Status Again to see the latest progress without starting a duplicate build.',
      ],
    }
  }

  if (
    code === 'REPOSITORY_NOT_ACCESSIBLE' ||
    code === 'CLOUDFLARE_GITHUB_AUTH_ERROR' ||
    code === 'REPOSITORY_IDENTITY_MISMATCH'
  ) {
    return {
      category: 'Repository access',
      heading: 'Unable to access your repository',
      explanation:
        'The selected hosting platform does not have permission to access this private repository.',
      steps: [
        'If your hosting integration is managed by DeployMind, ask the administrator to grant repository access to the hosting platform.',
        'Confirm the GitHub repository still exists and has not been renamed or deleted.',
        'Private repository visibility does not need to be changed unless required by your organization policy.',
      ],
    }
  }

  if (code === 'UNSUPPORTED_FRAMEWORK') {
    return {
      category: 'Unsupported technology',
      heading: "We couldn't publish your website",
      explanation:
        "This hosting platform doesn't currently support your project type.",
      steps: [
        'Go back to hosting selection and choose another compatible platform if available.',
        'Check that your project uses a supported static or frontend framework.',
      ],
    }
  }

  if (
    code === 'MISSING_BUILD_CONFIGURATION' ||
    code === 'INVALID_BUILD_CONFIGURATION'
  ) {
    return {
      category: 'Project settings',
      heading: "We couldn't publish your website",
      explanation:
        'Your project needs additional or corrected build settings before it can be published.',
      steps: [
        'Check your build output folder (for example, dist or build).',
        'Verify the detected project configuration and build command.',
        'Review the technical details below for the specific setting mentioned.',
      ],
    }
  }

  if (
    status === 401 ||
    status === 403 ||
    code.includes('AUTH') ||
    code.includes('CREDENTIAL') ||
    code.includes('PERMISSION') ||
    code.includes('OWNER_ID') ||
    code.includes('ENVIRONMENT_ID')
  ) {
    return {
      category: 'Authorization issue',
      heading: "We couldn't publish your website",
      explanation:
        'The deployment service or hosting platform rejected authorization for this request.',
      steps: [
        'If your session expired, sign in again and reopen this project.',
        'Verify that the hosting platform connection is configured properly.',
        'Review the technical details below if you are reporting this issue.',
      ],
    }
  }

  if (
    code === 'REQUEST_TIMEOUT' ||
    code === 'NETWORK_ERROR' ||
    code.includes('NETWORK') ||
    code.includes('TIMEOUT')
  ) {
    return {
      category: 'Connection interrupted',
      heading: 'Connection interrupted',
      explanation:
        'A network interruption prevented us from getting a complete response. Your deployment status is currently unknown.',
      steps: [
        'Check your internet connection and select Check Status Again.',
        'Avoid starting another deployment until you confirm the current status.',
      ],
    }
  }

  if (deployStatus === 'build_failed') {
    return {
      category: 'Build failure',
      heading: "We couldn't publish your website",
      explanation:
        'The hosting platform stopped while building your website. Review the build log details below to see the exact message.',
      steps: [
        'Check your build command matches your project scripts.',
        'Verify all required dependencies are listed in package.json.',
        'Review the build error details in the log section below.',
      ],
    }
  }

  if (
    deployStatus === 'cancelled' ||
    deployStatus === 'canceled' ||
    deployStatus === 'skipped'
  ) {
    return {
      category: 'Cancelled',
      heading: 'Publishing was cancelled',
      explanation:
        'The hosting platform stopped or skipped this deployment before finishing.',
      steps: [
        'Review the log details below if available.',
        'Select Try Again when you are ready to publish again.',
      ],
    }
  }

  if (code === 'DUPLICATE_DEPLOYMENT_REQUEST') {
    return {
      category: 'Already in progress',
      heading: 'A deployment is already running',
      explanation:
        'Another deployment for this project is currently active. Please wait for it to finish.',
      steps: [
        'Use Check Status Again to view the latest progress.',
        'Do not submit another deployment right now.',
      ],
    }
  }

  return {
    category: 'Publishing issue',
    heading: "We couldn't publish your website",
    explanation:
      'The deployment did not finish successfully. Review the technical details and logs below before trying again.',
    steps: [
      'Check the technical details and log messages below for specific clues.',
      'Confirm your project settings and GitHub repository are ready.',
      'Select Try Again once you are ready to retry publishing.',
    ],
  }
}

const FRIENDLY_READINESS_COPY = {
  'framework-detected': {
    label: 'Project technology identified',
    failMessage: "We couldn't identify your project's technology.",
  },
  'build-config': {
    label: 'Build settings available',
    failMessage: 'Your project needs additional build settings.',
  },
  'output-dir': {
    label: 'Website output folder set',
    failMessage: 'Select the folder containing your finished website.',
  },
  'build-command': {
    label: 'Build command available',
    failMessage: 'Add a build command so your website can be prepared.',
  },
  'github-linked': {
    label: 'GitHub repository connected',
    failMessage: 'Your GitHub project information is incomplete.',
  },
  'repo-id': {
    label: 'Repository identifier saved',
    failMessage: 'Your GitHub project information is incomplete.',
  },
  'commit-sha': {
    label: 'Latest project snapshot saved',
    failMessage: 'Finish uploading your project files before publishing.',
  },
  'provider-compatibility': {
    label: 'Hosting platform compatibility',
    failMessage:
      "This hosting platform doesn't currently support your project type.",
  },
  'repo-access': {
    label: 'Repository access check pending',
    warnMessage:
      'Repository access is checked when you publish. Private repositories are never changed to Public automatically.',
  },
  'project-active': {
    label: 'Project ready for publishing',
  },
  'project-exists': {
    label: 'Project record loaded',
  },
}

export const getFriendlyReadinessCheck = (check) => {
  if (!check || typeof check !== 'object') return check
  const mapping = FRIENDLY_READINESS_COPY[check.id]
  if (!mapping) return check

  if (check.status === 'fail' && mapping.failMessage) {
    return {
      ...check,
      label: mapping.label || check.label,
      message: mapping.failMessage,
      technicalMessage: check.message,
    }
  }

  if (check.status === 'warn' && mapping.warnMessage) {
    return {
      ...check,
      label: mapping.label || check.label,
      message: mapping.warnMessage,
      technicalMessage: check.message,
    }
  }

  return {
    ...check,
    label: mapping.label || check.label,
    technicalMessage: check.message,
  }
}
