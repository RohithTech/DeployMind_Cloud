import rocketIllustration from '@/assets/illustrations/help/rocket.svg'
import zipIllustration from '@/assets/illustrations/help/zip-folder.svg'
import technologyIllustration from '@/assets/illustrations/help/technology.svg'
import cloudServerIllustration from '@/assets/illustrations/help/cloud-server.svg'
import troubleshootingIllustration from '@/assets/illustrations/help/troubleshooting.svg'
import securityIllustration from '@/assets/illustrations/help/security.svg'
import { MAX_UPLOAD_SIZE_BYTES, MAX_UPLOAD_SIZE_LABEL } from '@/utils/fileFormat'
import { PROVIDER_DEFINITIONS } from '@/utils/providerCompatibility'

export const HELP_CATEGORIES = [
  {
    id: 'getting-started',
    title: 'Publish my first site',
    description: 'Upload your project, review its settings, and publish.',
    illustration: rocketIllustration,
    keywords: 'new project account first website publish',
  },
  {
    id: 'preparing-project',
    title: 'Prepare a ZIP',
    description: 'Choose the right project files and protect private data.',
    illustration: zipIllustration,
    keywords: 'zip upload files windows package json node_modules',
  },
  {
    id: 'supported-technologies',
    title: 'Supported projects',
    description: 'Check which project types each hosting platform supports.',
    illustration: technologyIllustration,
    keywords: 'framework React Vite Vue HTML JavaScript compatibility',
  },
  {
    id: 'hosting-deployment',
    title: 'Choose a host',
    description: 'Compare Render and Cloudflare Pages for your project.',
    illustration: cloudServerIllustration,
    keywords: 'Render Cloudflare Pages GitHub repository logs retry',
  },
  {
    id: 'troubleshooting',
    title: 'Fix an error',
    description: 'Look up common upload and publishing problems.',
    illustration: troubleshootingIllustration,
    keywords: 'error failure network rate limit build output directory',
  },
  {
    id: 'account-security',
    title: 'Account & security',
    description: 'Get help signing in, recovering access, and managing sessions.',
    illustration: securityIllustration,
    keywords: 'registration login OTP password reset logout all devices',
  },
]

export const GETTING_STARTED_STEPS = [
  'Create an account and sign in to DeployMind.',
  'Choose New Project from the navigation.',
  'Select a ZIP file containing your website project.',
  'Let DeployMind analyse the project files.',
  'Review the detected technology and suggested project settings.',
  'Choose the GitHub repository visibility, then create the project.',
  'Choose Render or Cloudflare Pages when that provider supports your project.',
  'Confirm publishing and monitor the deployment progress and logs.',
  'When publishing succeeds, open or share the website link shown on screen.',
]

export const ZIP_WINDOWS_STEPS = [
  'Open the folder that contains your project files in File Explorer.',
  'Select the project files and folders you want to upload.',
  'Right-click the selection. On Windows 11 choose Compress to ZIP file; on Windows 10 choose Send to, then Compressed (zipped) folder.',
  'Give the archive a clear name and check that it is no larger than the displayed upload limit.',
  'Open the ZIP once to confirm it contains your project files, then select it in New Project.',
]

export const ZIP_INCLUDED_FILES = [
  {
    title: 'index.html',
    text: 'The browser entry file for a plain static site. Framework projects may generate their final HTML during the build.',
  },
  {
    title: 'package.json',
    text: 'For JavaScript framework projects, this lists dependencies and scripts such as the build command.',
  },
  {
    title: 'src folder',
    text: 'Contains application source such as React components, styles, or JavaScript entry files.',
  },
  {
    title: 'Build configuration',
    text: 'Include files the project needs, such as vite.config.js, and the correct output settings for the selected provider.',
  },
  {
    title: 'Lock file',
    text: 'Include the project’s existing package-lock.json, pnpm-lock.yaml, or yarn.lock so dependency versions can be reproduced.',
  },
]

export const ZIP_EXCLUDED_FILES = [
  'node_modules and .git folders (the upload processor excludes these)',
  'Temporary files, editor backups, and unrelated downloads',
  'Private .env files, API keys, passwords, and access tokens',
  'Private certificates or key files, such as .pem, .key, .p12, and .pfx',
  'Generated dist/build folders when the host will build from source; keep them only when they are the actual files you intend to publish',
]

export const ZIP_PROJECT_STRUCTURES = [
  {
    id: 'html-project',
    title: 'HTML/CSS/JS',
    description: 'A simple static site can be opened from its index.html entry file.',
    files: [
      { name: 'my-website/', type: 'folder', depth: 0 },
      { name: 'index.html', type: 'file', depth: 1 },
      { name: 'styles.css', type: 'file', depth: 1 },
      { name: 'script.js', type: 'file', depth: 1 },
      { name: 'assets/', type: 'folder', depth: 1 },
      { name: 'images/', type: 'folder', depth: 2 },
    ],
  },
  {
    id: 'vite-project',
    title: 'React + Vite',
    description: 'Include the project manifest, source, entry HTML, and Vite configuration.',
    files: [
      { name: 'my-react-app/', type: 'folder', depth: 0 },
      { name: 'package.json', type: 'file', depth: 1 },
      { name: 'package-lock.json', type: 'file', depth: 1 },
      { name: 'index.html', type: 'file', depth: 1 },
      { name: 'vite.config.js', type: 'file', depth: 1 },
      { name: 'src/', type: 'folder', depth: 1 },
      { name: 'main.jsx', type: 'file', depth: 2 },
      { name: 'App.jsx', type: 'file', depth: 2 },
      { name: 'public/', type: 'folder', depth: 1 },
    ],
  },
  {
    id: 'cra-project',
    title: 'Create React App',
    description: 'Keep the package manifest and the public and src application files.',
    files: [
      { name: 'my-react-app/', type: 'folder', depth: 0 },
      { name: 'package.json', type: 'file', depth: 1 },
      { name: 'package-lock.json', type: 'file', depth: 1 },
      { name: 'public/', type: 'folder', depth: 1 },
      { name: 'index.html', type: 'file', depth: 2 },
      { name: 'src/', type: 'folder', depth: 1 },
      { name: 'index.js', type: 'file', depth: 2 },
    ],
  },
]

export const FRAMEWORK_NAMES = [
  ...new Set(
    PROVIDER_DEFINITIONS.flatMap((provider) => provider.supportedFrameworks)
  ),
]

export const FRAMEWORK_COMPATIBILITY = FRAMEWORK_NAMES.map((framework) => ({
  id: `framework-${framework.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
  framework,
  providers: PROVIDER_DEFINITIONS.map((provider) => ({
    id: provider.id,
    name: provider.name,
    supported: provider.supportedFrameworks.includes(framework),
  })),
}))

export const HOSTING_GUIDES = PROVIDER_DEFINITIONS.map(
  ({ id, name, description }) => ({ id, name, description })
)

export const HOSTING_GUIDE_POINTS = [
  {
    title: 'Choose a compatible provider',
    text: 'Use the compatibility table above and the provider cards shown for your project. A framework being detected does not mean every hosting platform can publish it.',
  },
  {
    title: 'What publishing does',
    text: 'Publishing asks the selected provider to build or serve your saved project using its configured commands and output folder. The provider may take a few minutes to finish.',
  },
  {
    title: 'Why GitHub access is needed',
    text: 'DeployMind creates and connects a GitHub repository during project setup. The selected provider must be able to read that repository to publish the website; private repository access is checked during deployment.',
  },
  {
    title: 'Repository privacy and website access are different',
    text: 'Repository visibility controls who can read your source code on GitHub. It does not make the published website private. A live website link may be publicly accessible even when its source repository is private.',
  },
  {
    title: 'Progress, logs, and recovery',
    text: 'Deployments run asynchronously in the background queue, so you can safely refresh or leave the page and resume tracking from Deployments. If a deployment fails, review the logs and rule-based diagnostics before starting a new deployment. Duplicate active deployments for the same project and provider are blocked automatically.',
  },
]

export const TROUBLESHOOTING_ISSUES = [
  {
    id: 'invalid-zip',
    title: 'Invalid ZIP file',
    whatHappened: 'The selected file could not be accepted as a ZIP archive.',
    possibleCauses: [
      'The file is not actually a ZIP archive, even if its name ends in .zip.',
      'The archive is incomplete, damaged, empty, or uses an unsupported format.',
    ],
    nextSteps: [
      'Create a new ZIP from the original project folder.',
      'Open the ZIP on your computer to check that it is readable.',
      'Choose the new .zip file and try the upload again.',
    ],
    errorCodes: [
      'INVALID_ZIP',
      'INVALID_ZIP_SIGNATURE',
      'CORRUPTED_ZIP',
      'UNSUPPORTED_FILE_TYPE',
    ],
  },
  {
    id: 'zip-size-exceeded',
    title: 'ZIP size exceeded',
    whatHappened: `The upload is larger than the ${MAX_UPLOAD_SIZE_LABEL} limit.`,
    possibleCauses: [
      'The archive may include large generated folders, dependencies, or unrelated files.',
    ],
    nextSteps: [
      'Remove node_modules, temporary files, and unnecessary generated output.',
      'Keep the source files and required configuration, then create a smaller ZIP.',
      `Check that the new archive is no larger than ${MAX_UPLOAD_SIZE_LABEL}.`,
    ],
    errorCodes: ['FILE_TOO_LARGE'],
  },
  {
    id: 'missing-index-html',
    title: 'Missing index.html',
    whatHappened:
      'A static website needs an HTML entry file for a browser or static host to load.',
    possibleCauses: [
      'index.html may be missing, named differently, or nested in an unexpected folder.',
      'For a framework app, the selected output folder may not contain the built site entry file.',
    ],
    nextSteps: [
      'For a plain HTML site, include index.html in the intended site folder.',
      'For a framework project, check its build settings and output folder.',
      'Review the analysis result and provider compatibility before publishing.',
    ],
    errorCodes: [],
  },
  {
    id: 'missing-package-json',
    title: 'Missing package.json',
    whatHappened:
      'A JavaScript framework project may need package.json so its dependencies and scripts can be identified.',
    possibleCauses: [
      'The ZIP may contain only a nested project folder, or package.json may not have been included.',
      'The project may be a plain static site, which does not need package.json.',
    ],
    nextSteps: [
      'For React, Vite, Vue, or another JavaScript app, include the correct package.json.',
      'Include a matching lock file when the project has one.',
      'For plain HTML/CSS/JS, confirm index.html and its referenced assets are included.',
    ],
    errorCodes: ['MISSING_PACKAGE_JSON', 'INVALID_PACKAGE_JSON'],
  },
  {
    id: 'unsupported-framework',
    title: 'Unsupported framework',
    whatHappened:
      'The selected hosting platform does not currently support this project technology.',
    possibleCauses: [
      'The framework may not be in that platform’s supported list.',
      'The project may have been detected as a different framework than expected.',
    ],
    nextSteps: [
      'Check the supported technologies table and provider cards.',
      'Review the detected technology and build settings in the project.',
      'Choose another provider only if it is shown as compatible.',
    ],
    errorCodes: ['UNSUPPORTED_FRAMEWORK'],
    guidance: { error: { code: 'UNSUPPORTED_FRAMEWORK' } },
  },
  {
    id: 'missing-build-configuration',
    title: 'Missing build configuration',
    whatHappened:
      'The selected hosting platform needs build settings that are not available or valid for this project.',
    possibleCauses: [
      'A framework project may be missing a build command or output directory.',
      'A saved setting may not match the project’s actual build output.',
    ],
    nextSteps: [
      'Check the build command in package.json scripts and the project settings.',
      'Confirm the output folder (often dist for Vite or build for Create React App) matches the project.',
      'For plain HTML/CSS/JS, verify the site entry file and selected root folder.',
    ],
    errorCodes: ['MISSING_BUILD_CONFIGURATION', 'INVALID_BUILD_CONFIGURATION'],
    guidance: { error: { code: 'MISSING_BUILD_CONFIGURATION' } },
  },
  {
    id: 'incorrect-output-directory',
    title: 'Incorrect output directory',
    whatHappened:
      'The host may not find the finished website files in the configured output folder.',
    possibleCauses: [
      'The build command may write to a different directory.',
      'The output directory may point to a source folder rather than the generated site.',
    ],
    nextSteps: [
      'Run the project build locally if possible and note the output folder it creates.',
      'Set the output directory to that folder in the project configuration.',
      'For Cloudflare Pages framework builds, the output directory must be a non-root folder.',
    ],
    errorCodes: ['MISSING_BUILD_CONFIGURATION', 'INVALID_BUILD_CONFIGURATION'],
    guidance: { error: { code: 'MISSING_BUILD_CONFIGURATION' } },
  },
  {
    id: 'github-access',
    title: 'GitHub repository access failure',
    whatHappened:
      'The hosting provider could not access the project repository during publishing.',
    possibleCauses: [
      'The repository may have been renamed, removed, or disconnected.',
      'The provider may not have permission to read the repository, especially if it is private.',
    ],
    nextSteps: [
      'Confirm that the repository still exists and the saved repository link is correct.',
      'Check the provider’s GitHub authorization and repository access settings.',
      'Do not change a private repository to public unless you intend to expose its source code.',
    ],
    errorCodes: [
      'REPOSITORY_NOT_ACCESSIBLE',
      'CLOUDFLARE_GITHUB_AUTH_ERROR',
      'REPOSITORY_IDENTITY_MISMATCH',
    ],
    guidance: { error: { code: 'REPOSITORY_NOT_ACCESSIBLE' } },
  },
  {
    id: 'duplicate-project-name',
    title: 'Duplicate project name',
    whatHappened:
      'The requested project or GitHub repository name is already in use.',
    possibleCauses: [
      'A project with the same name already exists in your DeployMind account.',
      'The repository name may already exist on GitHub or be linked to another project.',
    ],
    nextSteps: [
      'Choose a different project name.',
      'Check your Projects list before submitting again.',
      'If a previous upload reported an uncertain result, check existing projects before retrying.',
    ],
    errorCodes: ['DUPLICATE_PROJECT_SLUG', 'DUPLICATE_PROJECT_RESOURCE', 'DUPLICATE_REPOSITORY'],
  },
  {
    id: 'deployment-build-failure',
    title: 'Deployment build failure',
    whatHappened:
      'The hosting provider stopped while preparing the website. The exact reason depends on the provider log.',
    possibleCauses: [
      'A build command, dependency, source file, or configuration may not match the project.',
      'The provider log may identify a different issue.',
    ],
    nextSteps: [
      'Open the deployment logs and read the first error reported by the build.',
      'Check that package.json contains the scripts and dependencies the project needs.',
      'Correct the project settings, then retry from the deployment page.',
    ],
    errorCodes: ['build_failed'],
    guidance: { deployment: { status: 'build_failed' } },
  },
  {
    id: 'network-connection',
    title: 'Network connection failure',
    whatHappened:
      'A network interruption prevented DeployMind from receiving a complete response.',
    possibleCauses: [
      'Your connection may have dropped, or a request to the service may have timed out.',
      'The response may be incomplete, so the deployment state can be uncertain.',
    ],
    nextSteps: [
      'Check your internet connection and reload the project page.',
      'If a deployment may have started, check its status before trying again.',
      'Avoid starting a second deployment while the first one may still be running.',
    ],
    errorCodes: [
      'NETWORK_ERROR',
      'REQUEST_TIMEOUT',
      'RENDER_NETWORK_ERROR',
      'CLOUDFLARE_NETWORK_ERROR',
      'RENDER_TIMEOUT_ERROR',
      'CLOUDFLARE_TIMEOUT_ERROR',
    ],
    guidance: { error: { code: 'NETWORK_ERROR' } },
  },
  {
    id: 'monitoring-unavailable',
    title: 'Deployment monitoring unavailable',
    whatHappened:
      'DeployMind could not retrieve a progress update. The website may still be publishing.',
    possibleCauses: [
      'A status request may have failed or timed out.',
      'The provider may not have returned a status update yet.',
    ],
    nextSteps: [
      'Use Check Status Again on the deployment screen.',
      'Do not start a duplicate deployment while the current status is uncertain.',
      'Review the hosting provider dashboard if progress remains unavailable.',
    ],
    errorCodes: [],
    guidance: { mode: 'monitoring_unavailable' },
  },
  {
    id: 'rate-limiting',
    title: 'Rate limiting',
    whatHappened:
      'Too many requests were received in a short time, so the service asks you to wait.',
    possibleCauses: [
      'Repeated upload, retry, or status-check requests may have reached a rate limit.',
    ],
    nextSteps: [
      'Wait for the displayed cooldown period before trying again.',
      'Avoid repeatedly clicking retry or status-check controls.',
    ],
    errorCodes: [
      'RATE_LIMIT_EXCEEDED',
      'RENDER_RATE_LIMIT_EXCEEDED',
      'CLOUDFLARE_RATE_LIMIT_EXCEEDED',
      'HTTP 429',
    ],
    guidance: { error: { status: 429, code: 'RATE_LIMIT' } },
  },
]

export const HELP_FAQ_ITEMS = [
  {
    id: 'faq-what-is-deploymind',
    question: 'What is DeployMind?',
    answer:
      'DeployMind helps you upload a website project, review its detected technology and settings, save the project to GitHub, and publish it through a compatible Render or Cloudflare Pages provider.',
    keywords: 'purpose website hosting deploy',
    category: 'Getting Started',
  },
  {
    id: 'faq-github-account',
    question: 'Do I need a GitHub account?',
    answer:
      'The project flow creates or uses a GitHub repository and does not ask you to sign in to GitHub separately. You need access to that repository if you want to view or manage its source directly, and the hosting provider must be able to read it to publish the site.',
    keywords: 'repository github account access',
    category: 'Getting Started',
  },
  {
    id: 'faq-project-types',
    question: 'Which project types can I upload?',
    answer:
      'The current provider definitions support HTML/CSS/JS, React + Vite, Create React App, Vanilla Vite, and Vue + Vite in the combinations shown in the compatibility table. Other detected technologies are not automatically publishable.',
    keywords: 'framework supported technologies upload',
    category: 'Supported Technologies',
  },
  {
    id: 'faq-zip-limit',
    question: 'What is the maximum ZIP file size?',
    answer: `The upload limit is ${MAX_UPLOAD_SIZE_LABEL} (${MAX_UPLOAD_SIZE_BYTES.toLocaleString()} bytes).`,
    keywords: 'file size upload limit FILE_TOO_LARGE',
    category: 'Preparing Your Project',
  },
  {
    id: 'faq-react',
    question: 'Can I upload a React project?',
    answer:
      'Yes, if it is React + Vite or Create React App and its required files and build settings are included. Both current hosting platforms list those frameworks; verify each in the table.',
    keywords: 'React Vite Create React App',
    category: 'Supported Technologies',
  },
  {
    id: 'faq-source-storage',
    question: 'Where is my source code stored?',
    answer:
      'Project setup uploads the source to the GitHub repository associated with the project. DeployMind also stores project metadata so it can show the project and its publishing settings.',
    keywords: 'source files GitHub MongoDB project',
    category: 'Account and Security',
  },
  {
    id: 'faq-repository-visibility',
    question: 'What does repository visibility mean?',
    answer:
      'Visibility controls who can read the source repository on GitHub. It is separate from the published website: a private repository does not automatically make its live website private.',
    keywords: 'public private GitHub website access',
    category: 'Account and Security',
  },
  {
    id: 'faq-after-project',
    question: 'What happens after I create a project?',
    answer:
      'DeployMind saves the project and its GitHub repository. The website is not live yet; continue to publishing, choose a compatible provider, confirm, and monitor deployment progress.',
    keywords: 'create project upload repository publish',
    category: 'Getting Started',
  },
  {
    id: 'faq-analysis',
    question: 'How does automatic project analysis work?',
    answer:
      'DeployMind first uses automatic project detection. If that is not enough, configured external analysis providers may be used to suggest setup settings. Review the result and settings before creating the project.',
    keywords: 'analysis detection AI Gemini Groq',
    category: 'Getting Started',
  },
  {
    id: 'faq-external-providers',
    question: 'Can external AI providers process project data?',
    answer:
      'When automatic detection is insufficient, project-structure information may be sent to a configured Gemini or Groq analysis provider to suggest settings. The upload screen explains this disclosure. Review your files and remove secrets before uploading.',
    keywords: 'AI external provider Gemini Groq privacy',
    category: 'Account and Security',
  },
  {
    id: 'faq-unsupported-framework',
    question: 'Why is my framework unsupported?',
    answer:
      'Automatic detection and provider support are different. DeployMind may recognize a technology even when neither current hosting platform supports publishing it. Check the compatibility table and the provider cards for your saved project.',
    keywords: 'framework detection provider UNSUPPORTED_FRAMEWORK',
    category: 'Supported Technologies',
  },
  {
    id: 'faq-build-command',
    question: 'What is a build command?',
    answer:
      'A build command runs the project script that prepares the website files for publishing. For many Vite projects the script is npm run build, but use the command configured for your own project. Plain HTML/CSS/JS does not require a build command.',
    keywords: 'npm run build package.json script',
    category: 'Supported Technologies',
  },
  {
    id: 'faq-output-directory',
    question: 'What is an output directory?',
    answer:
      'It is the folder containing the finished website files after a build, such as dist for many Vite projects or build for many Create React App projects. The correct value depends on the project and provider.',
    keywords: 'dist build output folder directory',
    category: 'Supported Technologies',
  },
  {
    id: 'faq-deployment-failed',
    question: 'Why did my deployment fail?',
    answer:
      'There can be several causes, including a build setting, unsupported framework, repository access, or a provider issue. Open the deployment logs and technical details for the specific failure instead of assuming a cause.',
    keywords: 'build failure logs error troubleshooting',
    category: 'Troubleshooting',
  },
  {
    id: 'faq-retry-deployment',
    question: 'How do I retry a deployment?',
    answer:
      'Review the deployment logs and rule-based error diagnostics on the deployment details page, then return to provider selection to start a new deployment. Active duplicate deployments for the same project and provider are prevented automatically.',
    keywords: 'retry deploy new deployment status duplicate',
    category: 'Troubleshooting',
  },
  {
    id: 'faq-deploy-without-reupload',
    question: 'Can I deploy a project without uploading it again?',
    answer:
      'After project creation has saved the source to GitHub, you can open that existing project and start or retry publishing without selecting the ZIP again.',
    keywords: 'reuse source repository upload again',
    category: 'Hosting and Deployment',
  },
  {
    id: 'faq-reset-password',
    question: 'How do I reset my password?',
    answer:
      'Use Forgot password from the sign-in page, enter your email, verify the six-digit code, and follow the reset-password step.',
    keywords: 'forgot password OTP reset',
    category: 'Account and Security',
  },
  {
    id: 'faq-otp-validity',
    question: 'How long is my OTP valid?',
    answer:
      'The default OTP lifetime is 60 seconds. The actual countdown is returned by the service and shown during verification; request a new code if it expires.',
    keywords: 'six digit code expiry 60 seconds verify',
    category: 'Account and Security',
  },
  {
    id: 'faq-logout-all',
    question: 'Can I log out from all devices?',
    answer:
      'Yes. Open your profile menu and choose the sign-out-all-devices option. DeployMind will confirm when the request succeeds.',
    keywords: 'logout sessions revoke account security',
    category: 'Account and Security',
  },
  {
    id: 'faq-deployment-statistics',
    question: 'Why are some deployment statistics unavailable?',
    answer:
      'Deployment-history metrics are currently hidden because authoritative deployment history is not available for those dashboard statistics. The Deployments navigation page is also not implemented yet.',
    keywords: 'metrics statistics deployment history unavailable coming soon',
    category: 'Hosting and Deployment',
  },
]

export const POPULAR_HELP_QUESTIONS = [
  {
    id: 'popular-zip-files',
    targetId: 'preparing-project',
    question: 'What files go in my ZIP?',
    answer: `Include the files your project needs, such as ${ZIP_INCLUDED_FILES.map((item) => item.title).join(', ')}. The exact files depend on the project type. Leave out dependencies, temporary files, and private credentials.`,
    category: 'Preparing Your Project',
    keywords: 'index.html package.json src build configuration lock file',
  },
  {
    ...HELP_FAQ_ITEMS.find((item) => item.id === 'faq-deployment-failed'),
    id: 'popular-deployment-failure',
    targetId: 'faq-deployment-failed',
    question: 'Why did publishing fail?',
  },
  {
    ...HELP_FAQ_ITEMS.find((item) => item.id === 'faq-repository-visibility'),
    id: 'popular-source-privacy',
    targetId: 'faq-repository-visibility',
    question: 'Is my source code private?',
  },
]

export const ACCOUNT_SECURITY_GUIDE = [
  {
    title: 'Sign in',
    text: 'Use the sign-in page to access your protected DeployMind dashboard. To create a new account, sign out first and choose Register.',
    links: [],
  },
  {
    title: 'Forgot password',
    text: 'Enter the email address associated with your account to start recovery.',
    links: [{ label: 'Start recovery', to: '/forgot-password' }],
  },
  {
    title: 'Verify OTP',
    text: 'Enter the six-digit code from the password recovery flow. The default code expires after 60 seconds; use the on-screen countdown and request another code if it expires.',
    links: [{ label: 'Go to recovery', to: '/forgot-password' }],
  },
  {
    title: 'Reset password',
    text: 'After verifying the code, choose a new password that meets the displayed requirements. The reset token expires after five minutes by default.',
    links: [{ label: 'Start recovery', to: '/forgot-password' }],
  },
  {
    title: 'Sign out',
    text: 'Open your profile menu and choose Sign out to end the current session.',
    links: [],
  },
  {
    title: 'Sign out of all devices',
    text: 'Choose the sign-out-all-devices option from your profile menu. A successful request revokes active sessions across devices.',
    links: [],
  },
]

export const HELP_SEARCH_ITEMS = [
  ...HELP_CATEGORIES.map((category) => ({
    id: `category-${category.id}`,
    targetId: category.id,
    title: category.title,
    description: category.description,
    category: 'Help category',
    keywords: category.keywords,
  })),
  {
    id: 'guide-getting-started',
    targetId: 'getting-started',
    title: 'The project publishing steps',
    description: GETTING_STARTED_STEPS.join(' '),
    category: 'Getting Started',
    keywords: 'first project upload analyze review repository provider deploy',
  },
  {
    id: 'guide-zip-preparation',
    targetId: 'preparing-project',
    title: 'Prepare a project ZIP file',
    description: ZIP_WINDOWS_STEPS.join(' '),
    category: 'Preparing Your Project',
    keywords: `index.html package.json src vite.config.js package-lock.json pnpm-lock.yaml yarn.lock main.jsx App.jsx public node_modules .git .env API keys passwords certificates ${MAX_UPLOAD_SIZE_LABEL}`,
  },
  ...FRAMEWORK_COMPATIBILITY.map((item) => ({
    id: item.id,
    targetId: item.id,
    title: item.framework,
    description: `Supported by ${item.providers.filter((provider) => provider.supported).map((provider) => provider.name).join(' and ') || 'no current hosting platform'}.`,
    category: 'Supported Technologies',
    keywords: item.providers.map((provider) => provider.name).join(' '),
  })),
  {
    id: 'guide-hosting',
    targetId: 'hosting-deployment',
    title: 'Choose a host and understand publishing',
    description: HOSTING_GUIDE_POINTS.map((point) => `${point.title} ${point.text}`).join(' '),
    category: 'Hosting and Deployment',
    keywords: 'Render Cloudflare Pages GitHub private public URL live logs retry',
  },
  ...TROUBLESHOOTING_ISSUES.map((issue) => ({
    id: `issue-${issue.id}`,
    targetId: `troubleshooting-${issue.id}`,
    title: issue.title,
    description: [
      issue.whatHappened,
      ...issue.possibleCauses,
      ...issue.nextSteps,
      ...issue.errorCodes,
    ].join(' '),
    category: 'Troubleshooting',
    keywords: issue.errorCodes.join(' '),
  })),
  ...HELP_FAQ_ITEMS.map((item) => ({
    id: item.id,
    targetId: item.id,
    title: item.question,
    description: item.answer,
    category: 'Frequently Asked Questions',
    keywords: item.keywords,
  })),
  ...POPULAR_HELP_QUESTIONS.map((item) => ({
    id: item.id,
    targetId: item.targetId,
    title: item.question,
    description: item.answer,
    category: 'Quick Answer',
    keywords: item.keywords,
  })),
  {
    id: 'guide-account-security',
    targetId: 'account-security',
    title: 'Account and security',
    description: ACCOUNT_SECURITY_GUIDE.map((item) => `${item.title} ${item.text}`).join(' '),
    category: 'Account and Security',
    keywords: 'register login forgot password OTP verification logout sessions',
  },
]
