import {
    ValidationError,
    isValidRepoName
} from "../utils/fileValidator.js";
import {
    isSafeCommandString,
    sanitizeRelativePath
} from "../utils/configValidator.js";
import { cleanupPaths } from "../utils/cleanup.js";
import { extractAndValidateZip } from "../services/zip.service.js";
import { detectFramework } from "../services/rule-based/frameworkDetector.service.js";
import {
    getSupportedFrameworkIds,
    getSupportedFrameworkNames,
    getUnsupportedFrameworksMessage
} from "../services/rule-based/providerCompatibility.registry.js";
import {
    createRetryToken,
    verifyRetryToken,
    uploadFilesToRepository,
    getRepository
} from "../services/github.service.js";
import {
    ensurePlainProjectBody,
    validateProjectIdOrThrow
} from "../utils/projectValidation.utils.js";
import {
    CLOUDFLARE_TERMINAL_STATUSES,
    CloudflareServiceError,
    getCloudflareConfig,
    normalizeCloudflareProjectName,
    isValidCloudflareProjectName,
    isValidCloudflareDeployId,
    acquireCloudflareProjectLock,
    releaseCloudflareProjectLock,
    getPagesProject,
    updatePagesProjectBuildConfig,
    listPagesDeployments,
    triggerPagesDeployment,
    retryPagesDeployment,
    ensureOrReusePagesProject,
    resolveOrTriggerDeployment,
    createOrUpdateCloudflareRecord,
    getCloudflareRecord,
    appendCloudflareProgressLogs,
    getIncrementalCloudflareLogs,
    syncCloudflareDeploymentState,
    waitForCloudflareDeployment,
    startCloudflareDeploymentMonitor
} from "../services/cloudflare.service.js";
import * as defaultProjectService from "../services/project.service.js";
import { createProjectVersion } from "../services/projectVersion.service.js";

const SUPPORTED_CLOUDFLARE_FRAMEWORKS = getSupportedFrameworkIds("cloudflare");
const SUPPORTED_CLOUDFLARE_FRAMEWORKS_MESSAGE = getUnsupportedFrameworksMessage("cloudflare");

const validateRelativeBuildPath = (value, fieldName, allowDot = false) => {
    if (typeof value !== "string") {
        throw new ValidationError(
            `Custom ${fieldName} must be a string.`,
            400,
            "INVALID_BUILD_CONFIGURATION"
        );
    }

    const trimmed = value.trim();
    if (trimmed.length > 256 || /[\0\r\n\\]/.test(trimmed)) {
        throw new ValidationError(
            `Invalid characters in custom ${fieldName}.`,
            400,
            "INVALID_BUILD_CONFIGURATION"
        );
    }

    if (trimmed.includes("..") || trimmed.startsWith("/")) {
        throw new ValidationError(
            `Custom ${fieldName} must be a relative path without '..' or a leading '/'.`,
            400,
            "INVALID_BUILD_CONFIGURATION"
        );
    }

    if (trimmed && !/^[a-zA-Z0-9._/-]+$/.test(trimmed)) {
        throw new ValidationError(
            `Custom ${fieldName} contains unsupported characters.`,
            400,
            "INVALID_BUILD_CONFIGURATION"
        );
    }

    if (trimmed === "." && !allowDot) {
        throw new ValidationError(
            `Custom ${fieldName} cannot be '.' for this field.`,
            400,
            "INVALID_BUILD_CONFIGURATION"
        );
    }

    return trimmed.replace(/^\.\/+/, "").replace(/\/+$/, "") || (allowDot ? "." : "");
};

const resolveCloudflareFramework = (files, body = {}) => {
    const baseInfo = detectFramework(files, {
        allowedFrameworkIds: SUPPORTED_CLOUDFLARE_FRAMEWORKS,
        unsupportedMessage: SUPPORTED_CLOUDFLARE_FRAMEWORKS_MESSAGE,
        buildCommandMode: "buildOnly"
    });

    const isStaticHtml = baseInfo.framework === "HTML/CSS/JS";
    let buildCommand = isStaticHtml ? "" : baseInfo.buildCommand;
    let outputDir = isStaticHtml ? "." : baseInfo.publishPath;
    let rootDir = baseInfo.rootDir || "";

    if (body && body.buildCommand !== undefined) {
        if (typeof body.buildCommand !== "string") {
            throw new ValidationError(
                "Custom buildCommand must be a string.",
                400,
                "INVALID_BUILD_CONFIGURATION"
            );
        }
        const customCmd = body.buildCommand.trim();
        if (customCmd.length > 256 || /[\0\r\n]/.test(customCmd)) {
            throw new ValidationError(
                "Invalid custom buildCommand.",
                400,
                "INVALID_BUILD_CONFIGURATION"
            );
        }
        if (isStaticHtml && /\b(npm|yarn|pnpm)\b/i.test(customCmd)) {
            throw new ValidationError(
                "HTML/CSS/JS projects without package.json cannot use package manager build commands.",
                400,
                "INVALID_BUILD_CONFIGURATION"
            );
        }
        buildCommand = customCmd;
    }

    const rawOutputDir = body && body.outputDir !== undefined
        ? body.outputDir
        : body && body.destinationDir !== undefined
            ? body.destinationDir
            : body && body.publishPath !== undefined
                ? body.publishPath
                : undefined;

    if (rawOutputDir !== undefined) {
        const validatedOutput = validateRelativeBuildPath(rawOutputDir, "outputDir", true);
        if (!isStaticHtml && (!validatedOutput || validatedOutput === ".")) {
            throw new ValidationError(
                `Framework "${baseInfo.framework}" requires a non-empty build output directory (e.g., "${outputDir}").`,
                400,
                "INVALID_BUILD_CONFIGURATION"
            );
        }
        outputDir = validatedOutput || ".";
    }

    if (body && body.rootDir !== undefined && String(body.rootDir).trim() !== "") {
        rootDir = validateRelativeBuildPath(body.rootDir, "rootDir", false);
    }

    return {
        framework: baseInfo.framework,
        serviceType: "static_site",
        packageManager: baseInfo.packageManager,
        buildCommand,
        outputDir,
        rootDir
    };
};

const extractRetryToken = (req) => {
    const bodyToken = req.body && typeof req.body.retryToken === "string"
        ? req.body.retryToken.trim()
        : "";
    return bodyToken || req.get("x-retry-token") || null;
};

const verifyCloudflareRetryToken = (retryToken, expectedName, expectedProjectName = null) => {
    const payload = verifyRetryToken(retryToken, expectedName);
    if (payload.provider && payload.provider !== "cloudflare") {
        throw new ValidationError(
            "Retry token does not belong to a Cloudflare deployment.",
            403,
            "INVALID_RETRY_TOKEN"
        );
    }
    if (
        expectedProjectName &&
        payload.cloudflareProjectName &&
        payload.cloudflareProjectName !== expectedProjectName
    ) {
        throw new ValidationError(
            "Retry token does not match this Cloudflare Pages project.",
            403,
            "INVALID_RETRY_TOKEN"
        );
    }
    return payload;
};

const extractRepoNameFromGitHubUrl = (repoUrl, expectedOrg) => {
    if (typeof repoUrl !== "string" || !repoUrl.trim()) {
        return null;
    }

    try {
        const parsed = new URL(repoUrl.trim());
        const segments = parsed.pathname.replace(/\.git$/i, "").split("/").filter(Boolean);
        if (segments.length >= 2) {
            const owner = segments[0];
            const repo = segments[1];
            if (!expectedOrg || owner.toLowerCase() === expectedOrg.toLowerCase()) {
                return repo;
            }
        }
    } catch {
        return null;
    }

    return null;
};

const resolveLinkedGitHubRepo = (projectDetails, org) => {
    if (projectDetails.sourceType !== "github" || !projectDetails.repoName) {
        throw new CloudflareServiceError(
            "Cloudflare Pages project is not linked to a GitHub repository.",
            403,
            "REPOSITORY_PROJECT_MISMATCH"
        );
    }

    if (org && projectDetails.repoOwner && projectDetails.repoOwner.toLowerCase() !== org.toLowerCase()) {
        throw new CloudflareServiceError(
            "Cloudflare Pages project is not linked to a repository in the configured GitHub organization.",
            403,
            "REPOSITORY_PROJECT_MISMATCH"
        );
    }

    return {
        owner: projectDetails.repoOwner || org,
        repoName: projectDetails.repoName,
        githubRepoUrl: `https://github.com/${projectDetails.repoOwner || org}/${projectDetails.repoName}`
    };
};

const buildConfigSummary = (frameworkInfo) => ({
    serviceType: frameworkInfo.serviceType,
    packageManager: frameworkInfo.packageManager,
    buildCommand: frameworkInfo.buildCommand || null,
    outputDir: frameworkInfo.outputDir,
    rootDir: frameworkInfo.rootDir
});

const formatTimelineLogs = (timelineEvents) => (
    timelineEvents.map((evt, idx) => ({
        sequence: idx + 1,
        timestamp: evt.timestamp,
        level: evt.level || (evt.tag === "ERROR" ? "error" : "info"),
        source: "deploymind",
        tag: evt.tag,
        message: evt.message,
        formatted: `[${evt.tag}] ${evt.message}`
    }))
);

const buildCloudflareResponse = ({
    success = true,
    projectId = null,
    projectName,
    framework = null,
    githubRepoUrl = null,
    repositoryId = null,
    cloudflareProjectId = null,
    cloudflareProjectName = null,
    deployId = null,
    status,
    rawStatus = null,
    liveUrl = null,
    deploymentUrl = null,
    buildConfig = null,
    logs = [],
    retryToken = null,
    error = null,
    durationMs = undefined
}) => {
    const payload = {
        success,
        projectName,
        framework,
        provider: "cloudflare",
        githubRepoUrl,
        repositoryId,
        cloudflareProjectId,
        cloudflareProjectName,
        deployId,
        status,
        rawStatus,
        liveUrl,
        deploymentUrl,
        logs,
        error
    };

    if (projectId) {
        payload.projectId = projectId;
    }
    if (buildConfig) {
        payload.buildConfig = buildConfig;
    }
    if (retryToken) {
        payload.retryToken = retryToken;
    }
    if (durationMs !== undefined) {
        payload.durationMs = durationMs;
    }

    return payload;
};

const sendErrorResponse = (res, error, extra = {}) => {
    const status = error.status || 500;
    const payload = {
        success: false,
        provider: "cloudflare",
        code: error.code || "CLOUDFLARE_DEPLOYMENT_ERROR",
        message: error.message || "Cloudflare deployment request failed.",
        ...extra
    };

    if (error.details !== undefined) {
        payload.details = error.details;
    }

    return res.status(status).json(payload);
};

const ensureTrackedRecord = (projectName, deployId, projectDetails) => {
    let record = getCloudflareRecord(projectName, deployId);
    if (record) {
        return record;
    }

    const org = process.env.GITHUB_ORG ? process.env.GITHUB_ORG.trim() : null;
    const repoUrl = projectDetails.repoOwner && projectDetails.repoName
        ? `https://github.com/${projectDetails.repoOwner}/${projectDetails.repoName}`
        : null;
    const inferredName = extractRepoNameFromGitHubUrl(repoUrl, org)
        || projectDetails.repoName
        || projectDetails.projectName;

    record = createOrUpdateCloudflareRecord({
        cloudflareProjectId: projectDetails.projectId,
        cloudflareProjectName: projectDetails.projectName,
        deployId,
        projectName: inferredName,
        githubRepoUrl: repoUrl,
        branch: projectDetails.productionBranch || "main",
        liveUrl: projectDetails.liveUrl || null,
        status: "queued",
        rawStatus: "queued:idle"
    });

    return record;
};

const shouldWaitForCompletion = (req) => {
    const body = req.body || {};
    if (body.wait === false || String(body.wait).toLowerCase() === "false") {
        return false;
    }
    if (body.async === true || String(body.async).toLowerCase() === "true") {
        return false;
    }
    return true;
};

const SUPPORTED_CLOUDFLARE_FRAMEWORK_NAMES = getSupportedFrameworkNames("cloudflare");

const UNTRUSTED_CF_DEPLOY_BODY_FIELDS = new Set([
    "repositoryUrl",
    "githubRepoUrl",
    "repositoryId",
    "owner",
    "repoOwner",
    "repoName",
    "userId",
    "ownerId",
    "serviceId",
    "cloudflareProjectId",
    "cloudflareProjectName",
    "name",
    "visibility",
    "defaultBranch",
    "lastCommitSha"
]);

const parseCloudflareDeployRequest = (rawBody) => {
    const body = ensurePlainProjectBody(rawBody);
    const keys = Object.keys(body);

    const untrustedFound = keys.filter((k) => UNTRUSTED_CF_DEPLOY_BODY_FIELDS.has(k));
    if (untrustedFound.length > 0) {
        throw new ValidationError(
            `Client cannot supply repository, provider, or ownership field(s): ${untrustedFound.join(", ")}. Pass only { projectId }.`,
            403,
            "UNTRUSTED_DEPLOYMENT_FIELD",
            { rejectedFields: untrustedFound }
        );
    }

    const unexpectedFound = keys.filter((k) => k !== "projectId" && k !== "wait" && k !== "async");
    if (unexpectedFound.length > 0) {
        throw new ValidationError(
            `Unexpected field(s) in deployment request body: ${unexpectedFound.join(", ")}. Expected { projectId }.`,
            400,
            "UNEXPECTED_FIELDS",
            { unexpectedFields: unexpectedFound }
        );
    }

    if (body.projectId === undefined || body.projectId === null || body.projectId === "") {
        throw new ValidationError(
            "projectId is required. Upload the project via POST /api/projects/upload first and pass its MongoDB projectId.",
            400,
            "MISSING_PROJECT_ID"
        );
    }

    return validateProjectIdOrThrow(body.projectId);
};

const resolveStoredCloudflareConfig = (project) => {
    const framework = typeof project.detectedFramework === "string"
        ? project.detectedFramework.trim()
        : "";
    if (!framework) {
        throw new ValidationError(
            "Project framework and build configuration are missing. Run analysis or update buildConfig before deploying to Cloudflare Pages.",
            400,
            "MISSING_BUILD_CONFIGURATION"
        );
    }

    if (!SUPPORTED_CLOUDFLARE_FRAMEWORK_NAMES.has(framework)) {
        throw new ValidationError(
            SUPPORTED_CLOUDFLARE_FRAMEWORKS_MESSAGE,
            400,
            "UNSUPPORTED_FRAMEWORK"
        );
    }

    const cfg = project.buildConfig || {};
    const isStaticHtml = framework === "HTML/CSS/JS";

    const rawRoot = cfg.rootDirectory !== undefined && cfg.rootDirectory !== null
        ? String(cfg.rootDirectory)
        : "";
    const sanitizedRoot = rawRoot.trim()
        ? sanitizeRelativePath(rawRoot, { allowDot: true, allowEmpty: true })
        : "";
    if (sanitizedRoot === null) {
        throw new ValidationError(
            "Stored rootDirectory is invalid or unsafe.",
            400,
            "INVALID_BUILD_CONFIGURATION"
        );
    }
    const rootDir = sanitizedRoot === "." ? "" : sanitizedRoot;

    const rawOutput = cfg.outputDir !== undefined && cfg.outputDir !== null
        ? String(cfg.outputDir)
        : (isStaticHtml ? "." : "");
    const outputDir = rawOutput.trim()
        ? sanitizeRelativePath(rawOutput, { allowDot: true, allowEmpty: false })
        : null;
    if (!outputDir || (!isStaticHtml && outputDir === ".")) {
        throw new ValidationError(
            `Framework "${framework}" requires a non-empty build outputDir in project buildConfig.`,
            400,
            "MISSING_BUILD_CONFIGURATION"
        );
    }

    let buildCommand = "";
    if (!isStaticHtml) {
        const storedBuild = typeof cfg.buildCommand === "string" ? cfg.buildCommand.trim() : "";
        if (!storedBuild) {
            throw new ValidationError(
                `Framework "${framework}" requires a buildCommand in project buildConfig before deploying to Cloudflare Pages.`,
                400,
                "MISSING_BUILD_CONFIGURATION"
            );
        }
        if (!isSafeCommandString(storedBuild, { allowEmpty: false, allowChainedAnd: true })) {
            throw new ValidationError(
                "Stored buildCommand is invalid or unsafe.",
                400,
                "INVALID_BUILD_CONFIGURATION"
            );
        }
        buildCommand = storedBuild;
    }

    return {
        framework,
        serviceType: "static_site",
        packageManager: cfg.packageManager || null,
        buildCommand,
        outputDir,
        rootDir
    };
};

const verifyProjectReadyForCloudflare = async (project) => {
    if (project.deletion && project.deletion.cleanupStatus === "processing") {
        throw new ValidationError(
            "A deletion cleanup operation is currently in progress for this project.",
            409,
            "PROJECT_DELETION_IN_PROGRESS"
        );
    }

    if (project.sourceUpdate && ["processing", "db_pending"].includes(project.sourceUpdate.status)) {
        throw new ValidationError(
            "A source update is currently in progress or pending reconciliation for this project.",
            409,
            "SOURCE_UPDATE_IN_PROGRESS"
        );
    }

    if (project.status === "archived") {
        throw new ValidationError(
            "Archived projects cannot be deployed. Restore the project before deploying.",
            409,
            "PROJECT_ARCHIVED"
        );
    }

    const gh = project.github;
    if (!gh || !Number.isInteger(gh.repositoryId) || !gh.repositoryUrl || !gh.name || !gh.owner) {
        throw new ValidationError(
            "Project has no linked GitHub repository. Upload the project ZIP via POST /api/projects/upload first.",
            400,
            "MISSING_GITHUB_METADATA"
        );
    }

    if (
        !gh.lastCommitSha ||
        project.status === "upload_failed" ||
        project.status === "repo_created"
    ) {
        throw new ValidationError(
            "Source code upload is incomplete for this project. Complete the upload via POST /api/projects/upload before deploying.",
            409,
            "INCOMPLETE_SOURCE_UPLOAD"
        );
    }

    let repoInfo;
    try {
        repoInfo = await getRepository(gh.name);
    } catch (error) {
        if (error.status === 404 || error.status === 403) {
            throw new ValidationError(
                `GitHub repository "${gh.name}" is not accessible (${error.message}). Verify Cloudflare GitHub authorization; repository visibility will not be changed automatically.`,
                error.status,
                "REPOSITORY_NOT_ACCESSIBLE"
            );
        }
        throw error;
    }

    if (repoInfo.repositoryId && repoInfo.repositoryId !== gh.repositoryId) {
        throw new ValidationError(
            "Linked GitHub repository ID does not match the stored project metadata.",
            409,
            "REPOSITORY_IDENTITY_MISMATCH"
        );
    }

    return repoInfo;
};

/**
 * POST /api/projects/cloudflare/deploy
 * Manually triggers GitHub-connected Cloudflare Pages deployment using an existing MongoDB projectId.
 * No ZIP upload required. Uses existing Git integration (deployments_enabled: false on creation).
 */
export const deployCloudflare = async (req, res) => {
    const startTime = Date.now();
    const timelineEvents = [];
    let lockAcquiredFor = null;
    let projectRecord = null;
    let cfConfig = null;
    let cloudflareProject = null;
    let cloudflareProjectCreated = false;
    let deployment = null;

    try {
        if (!req.user || !req.user.id) {
            throw new ValidationError(
                "Authentication required. Provide a valid Bearer access token.",
                401,
                "AUTHENTICATION_REQUIRED"
            );
        }

        // 1. Validate JSON body strictly ({ projectId } only)
        const projectId = parseCloudflareDeployRequest(req.body);

        // Fail fast if Cloudflare credentials are missing
        getCloudflareConfig();

        // 2. Fetch existing Project from MongoDB & verify ownership
        projectRecord = await defaultProjectService.getProjectByIdForUser({
            projectId,
            userId: req.user.id,
            role: req.user.role
        });

        // 3. Reject archived/incomplete projects & verify GitHub repository metadata & access
        const repoInfo = await verifyProjectReadyForCloudflare(projectRecord);
        const gh = projectRecord.github;
        const branch = gh.defaultBranch || repoInfo.defaultBranch || "main";
        timelineEvents.push({
            tag: "INFO",
            timestamp: new Date().toISOString(),
            message: `Using existing GitHub repository (${gh.owner}/${gh.name}@${gh.lastCommitSha.slice(0, 7)})`
        });

        // 4. Validate stored framework & buildConfig for Cloudflare Pages compatibility
        cfConfig = resolveStoredCloudflareConfig(projectRecord);
        timelineEvents.push({
            tag: "INFO",
            timestamp: new Date().toISOString(),
            message: `Validated stored Cloudflare configuration (${cfConfig.framework})`
        });

        const existingCfName = projectRecord.providers &&
            projectRecord.providers.cloudflare &&
            projectRecord.providers.cloudflare.projectName
            ? projectRecord.providers.cloudflare.projectName
            : null;
        const cloudflareProjectName = existingCfName || normalizeCloudflareProjectName(gh.name);

        // 5. Prevent concurrent duplicate deployment requests for the same project
        acquireCloudflareProjectLock(cloudflareProjectName);
        lockAcquiredFor = cloudflareProjectName;

        // 6. Create GitHub-connected Cloudflare Pages project (auto-deploy disabled) or reuse existing
        const projectOutcome = await ensureOrReusePagesProject({
            projectName: cloudflareProjectName,
            repoOwner: gh.owner,
            repoName: gh.name,
            branch,
            buildCommand: cfConfig.buildCommand,
            outputDir: cfConfig.outputDir,
            rootDir: cfConfig.rootDir,
            allowReuse: Boolean(existingCfName)
        });

        cloudflareProject = projectOutcome.project;
        cloudflareProjectCreated = projectOutcome.created;

        // 7. Persist ONLY Cloudflare provider metadata inside the existing Project document
        projectRecord = await defaultProjectService.persistCloudflareProvider({
            projectId: projectRecord.id,
            userId: req.user.id,
            role: req.user.role,
            cfProjectId: cloudflareProject.projectId || null,
            cfProjectName: cloudflareProject.projectName,
            liveUrl: cloudflareProject.liveUrl || null
        });

        timelineEvents.push({
            tag: "INFO",
            timestamp: new Date().toISOString(),
            message: cloudflareProjectCreated
                ? `Cloudflare Pages project created (${cloudflareProject.projectName})`
                : `Reusing existing Cloudflare Pages project (${cloudflareProject.projectName})`
        });

        // 8. Manually trigger or resolve deployment for the stored commit SHA
        deployment = await resolveOrTriggerDeployment({
            projectName: cloudflareProject.projectName,
            projectDetails: cloudflareProject,
            branch,
            commitSha: gh.lastCommitSha,
            forceTrigger: !cloudflareProjectCreated
        });

        timelineEvents.push({
            tag: "INFO",
            timestamp: new Date().toISOString(),
            message: `Cloudflare deployment tracked (${deployment.deployId})`
        });

        // 9. Track & verify actual deployment status
        const record = createOrUpdateCloudflareRecord({
            cloudflareProjectId: cloudflareProject.projectId,
            cloudflareProjectName: cloudflareProject.projectName,
            deployId: deployment.deployId,
            projectName: gh.name,
            framework: cfConfig.framework,
            githubRepoUrl: gh.repositoryUrl,
            repositoryId: gh.repositoryId,
            branch,
            visibility: projectRecord.visibility,
            status: deployment.status,
            rawStatus: deployment.rawStatus,
            liveUrl: cloudflareProject.liveUrl || deployment.liveUrl,
            deploymentUrl: deployment.deploymentUrl
        });

        appendCloudflareProgressLogs(cloudflareProject.projectName, deployment.deployId, timelineEvents);

        const waitSync = shouldWaitForCompletion(req);
        const liveState = waitSync
            ? await waitForCloudflareDeployment(cloudflareProject.projectName, deployment.deployId)
            : await syncCloudflareDeploymentState(cloudflareProject.projectName, deployment.deployId);

        const updatedRecord = getCloudflareRecord(cloudflareProject.projectName, deployment.deployId) || record;

        const nextRetryToken = createRetryToken({
            org: gh.owner,
            name: gh.name,
            repositoryId: gh.repositoryId,
            provider: "cloudflare",
            cloudflareProjectName: cloudflareProject.projectName,
            cloudflareProjectId: cloudflareProject.projectId,
            issuedAt: Date.now()
        });

        const basePayload = {
            ...buildCloudflareResponse({
                success: true,
                projectId: projectRecord.id,
                projectName: projectRecord.name,
                framework: cfConfig.framework,
                githubRepoUrl: gh.repositoryUrl,
                repositoryId: gh.repositoryId,
                cloudflareProjectId: cloudflareProject.projectId,
                cloudflareProjectName: cloudflareProject.projectName,
                deployId: deployment.deployId,
                status: liveState.status,
                rawStatus: liveState.rawStatus,
                liveUrl: liveState.liveUrl || cloudflareProject.liveUrl,
                deploymentUrl: liveState.deploymentUrl || deployment.deploymentUrl,
                buildConfig: buildConfigSummary(cfConfig),
                logs: updatedRecord.logs,
                retryToken: nextRetryToken,
                error: null,
                durationMs: Date.now() - startTime
            }),
            repositoryUrl: gh.repositoryUrl,
            reusedProject: !cloudflareProjectCreated
        };

        if (
            liveState.status === "build_failed" ||
            liveState.status === "deployment_failed" ||
            liveState.status === "cancelled" ||
            liveState.status === "skipped"
        ) {
            return res.status(502).json({
                ...basePayload,
                success: false,
                code: "CLOUDFLARE_DEPLOYMENT_FAILED",
                message: liveState.error || "Cloudflare Pages deployment failed.",
                error: liveState.error || "Cloudflare Pages deployment failed.",
                repositoryPreserved: true,
                cloudflareProjectPreserved: true
            });
        }

        if (!CLOUDFLARE_TERMINAL_STATUSES.has(liveState.status)) {
            startCloudflareDeploymentMonitor(cloudflareProject.projectName, deployment.deployId);
            return res.status(202).json(basePayload);
        }

        return res.status(cloudflareProjectCreated ? 201 : 200).json(basePayload);
    } catch (error) {
        const durationMs = Date.now() - startTime;

        if (cloudflareProject) {
            return res.status(error.status || 502).json({
                ...buildCloudflareResponse({
                    success: false,
                    projectId: projectRecord ? projectRecord.id : null,
                    projectName: projectRecord ? projectRecord.name : null,
                    framework: cfConfig ? cfConfig.framework : null,
                    githubRepoUrl: projectRecord?.github?.repositoryUrl || null,
                    repositoryId: projectRecord?.github?.repositoryId || null,
                    cloudflareProjectId: cloudflareProject.projectId || null,
                    cloudflareProjectName: cloudflareProject.projectName || null,
                    deployId: deployment ? deployment.deployId : null,
                    status: "failed",
                    liveUrl: cloudflareProject.liveUrl || null,
                    deploymentUrl: deployment ? deployment.deploymentUrl : null,
                    logs: formatTimelineLogs(timelineEvents),
                    error: error.message,
                    durationMs
                }),
                code: error.code || "CLOUDFLARE_DEPLOYMENT_FAILED",
                message: error.message,
                cloudflareProjectPreserved: true,
                ...(error.details !== undefined ? { details: error.details } : {})
            });
        }

        const payload = {
            success: false,
            code: error.code || "CLOUDFLARE_DEPLOYMENT_FAILED",
            message: error.message || "Cloudflare deployment failed.",
            provider: "cloudflare",
            framework: cfConfig ? cfConfig.framework : null,
            logs: formatTimelineLogs(timelineEvents),
            error: error.message || "Cloudflare deployment failed.",
            durationMs
        };
        if (projectRecord) {
            payload.projectId = projectRecord.id;
        }
        if (error.details !== undefined) {
            payload.details = error.details;
        }
        return res.status(error.status || 500).json(payload);
    } finally {
        if (lockAcquiredFor) {
            releaseCloudflareProjectLock(lockAcquiredFor);
        }
    }
};

/**
 * GET /api/projects/cloudflare/:projectName/details
 */
export const getCloudflareProjectDetails = async (req, res) => {
    try {
        const { projectName } = req.params;
        if (!isValidCloudflareProjectName(projectName)) {
            return sendErrorResponse(
                res,
                new ValidationError(
                    "Invalid Cloudflare Pages project name format.",
                    400,
                    "INVALID_CLOUDFLARE_PROJECT_NAME"
                )
            );
        }

        const projectDetails = await getPagesProject(projectName);
        const githubRepoUrl = projectDetails.repoOwner && projectDetails.repoName
            ? `https://github.com/${projectDetails.repoOwner}/${projectDetails.repoName}`
            : null;

        return res.status(200).json({
            success: true,
            provider: "cloudflare",
            cloudflareProjectId: projectDetails.projectId,
            cloudflareProjectName: projectDetails.projectName,
            githubRepoUrl,
            branch: projectDetails.productionBranch,
            buildConfig: projectDetails.buildConfig,
            liveUrl: projectDetails.liveUrl,
            domains: projectDetails.domains,
            latestDeployment: projectDetails.latestDeployment,
            createdOn: projectDetails.createdOn
        });
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

/**
 * GET /api/projects/cloudflare/:projectName/:deployId/status
 */
export const getCloudflareDeploymentStatus = async (req, res) => {
    try {
        const { projectName, deployId } = req.params;
        if (!isValidCloudflareProjectName(projectName) || !isValidCloudflareDeployId(deployId)) {
            return sendErrorResponse(
                res,
                new ValidationError(
                    "Invalid Cloudflare projectName or deployId format.",
                    400,
                    "INVALID_DEPLOYMENT_IDENTIFIER"
                )
            );
        }

        const projectDetails = await getPagesProject(projectName);
        const record = ensureTrackedRecord(projectName, deployId, projectDetails);
        const liveState = await syncCloudflareDeploymentState(projectName, deployId);
        const updatedRecord = getCloudflareRecord(projectName, deployId) || record;

        return res.status(200).json(
            buildCloudflareResponse({
                success: true,
                projectName: updatedRecord.projectName || projectDetails.projectName,
                framework: updatedRecord.framework,
                githubRepoUrl: updatedRecord.githubRepoUrl,
                repositoryId: updatedRecord.repositoryId,
                cloudflareProjectId: projectDetails.projectId,
                cloudflareProjectName: projectDetails.projectName,
                deployId,
                status: liveState.status,
                rawStatus: liveState.rawStatus,
                liveUrl: liveState.liveUrl || projectDetails.liveUrl,
                deploymentUrl: liveState.deploymentUrl || updatedRecord.deploymentUrl,
                logs: updatedRecord.logs,
                error: liveState.error || null
            })
        );
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

/**
 * GET /api/projects/cloudflare/:projectName/:deployId/logs
 */
export const getCloudflareDeploymentLogs = async (req, res) => {
    try {
        const { projectName, deployId } = req.params;
        const { afterSequence = 0, since = null } = req.query || {};

        if (!isValidCloudflareProjectName(projectName) || !isValidCloudflareDeployId(deployId)) {
            return sendErrorResponse(
                res,
                new ValidationError(
                    "Invalid Cloudflare projectName or deployId format.",
                    400,
                    "INVALID_DEPLOYMENT_IDENTIFIER"
                )
            );
        }

        const projectDetails = await getPagesProject(projectName);
        ensureTrackedRecord(projectName, deployId, projectDetails);
        await syncCloudflareDeploymentState(projectName, deployId);

        const logPayload = getIncrementalCloudflareLogs(projectName, deployId, {
            afterSequence,
            since
        });

        return res.status(200).json({
            success: true,
            provider: "cloudflare",
            ...logPayload
        });
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

/**
 * POST /api/projects/cloudflare/:projectName/retry
 * Retries a failed deployment (or triggers one) on an existing Cloudflare Pages project without creating duplicate repos/projects.
 */
export const retryCloudflareDeployment = async (req, res) => {
    let lockAcquiredFor = null;

    try {
        if (req.project && req.project.deletion?.cleanupStatus === "processing") {
            return sendErrorResponse(
                res,
                new ValidationError(
                    "A deletion cleanup operation is currently in progress for this project.",
                    409,
                    "PROJECT_DELETION_IN_PROGRESS"
                )
            );
        }
        if (req.project && req.project.status === "archived") {
            return sendErrorResponse(
                res,
                new ValidationError(
                    "Archived projects cannot be deployed. Restore the project before retrying.",
                    409,
                    "PROJECT_ARCHIVED"
                )
            );
        }
        if (
            req.project?.sourceUpdate &&
            (["processing", "db_pending"].includes(req.project.sourceUpdate.status) ||
                Boolean(req.project.sourceUpdate.pendingCommitSha))
        ) {
            return sendErrorResponse(
                res,
                new ValidationError(
                    "A source update is currently in progress or pending recovery for this project.",
                    409,
                    "SOURCE_UPDATE_IN_PROGRESS"
                )
            );
        }

        const { projectName } = req.params;
        if (!isValidCloudflareProjectName(projectName)) {
            return sendErrorResponse(
                res,
                new ValidationError(
                    "Invalid Cloudflare Pages project name format.",
                    400,
                    "INVALID_CLOUDFLARE_PROJECT_NAME"
                )
            );
        }

        getCloudflareConfig();
        acquireCloudflareProjectLock(projectName);
        lockAcquiredFor = projectName;

        const body = req.body || {};
        const projectDetails = await getPagesProject(projectName);
        const org = process.env.GITHUB_ORG ? process.env.GITHUB_ORG.trim() : null;
        const linked = resolveLinkedGitHubRepo(projectDetails, org);

        const requestedName = typeof body.name === "string" && body.name.trim()
            ? body.name.trim()
            : linked.repoName;

        if (requestedName.toLowerCase() !== linked.repoName.toLowerCase()) {
            throw new ValidationError(
                "Requested project name does not match the GitHub repository linked to this Cloudflare Pages project.",
                403,
                "REPOSITORY_PROJECT_MISMATCH"
            );
        }

        const retryToken = extractRetryToken(req);
        let verifiedRepoId = null;
        if (retryToken) {
            const payload = verifyCloudflareRetryToken(retryToken, linked.repoName, projectName);
            verifiedRepoId = payload.repositoryId;
        } else {
            const repoInfo = await getRepository(linked.repoName);
            verifiedRepoId = repoInfo.repositoryId;
        }

        let targetDeployId = typeof body.deployId === "string" && body.deployId.trim()
            ? body.deployId.trim()
            : null;

        if (targetDeployId && !isValidCloudflareDeployId(targetDeployId)) {
            throw new ValidationError(
                "Invalid deployId format.",
                400,
                "INVALID_DEPLOYMENT_IDENTIFIER"
            );
        }

        let deployResult;
        if (targetDeployId) {
            deployResult = await retryPagesDeployment(projectName, targetDeployId);
        } else {
            const recent = await listPagesDeployments(projectName, { perPage: 5 });
            const failedOrLatest = recent.find((d) =>
                d.status === "build_failed" ||
                d.status === "deployment_failed" ||
                d.status === "cancelled"
            ) || recent[0];

            if (failedOrLatest) {
                deployResult = await retryPagesDeployment(projectName, failedOrLatest.deployId);
            } else {
                deployResult = await triggerPagesDeployment(projectName, {
                    branch: projectDetails.productionBranch || "main"
                });
            }
        }

        const record = createOrUpdateCloudflareRecord({
            cloudflareProjectId: projectDetails.projectId,
            cloudflareProjectName: projectDetails.projectName,
            deployId: deployResult.deployId,
            projectName: linked.repoName,
            githubRepoUrl: linked.githubRepoUrl,
            repositoryId: verifiedRepoId,
            branch: projectDetails.productionBranch || "main",
            status: deployResult.status,
            rawStatus: deployResult.rawStatus,
            liveUrl: projectDetails.liveUrl,
            deploymentUrl: deployResult.deploymentUrl
        });

        appendCloudflareProgressLogs(projectName, deployResult.deployId, [
            { tag: "INFO", message: `Retry deployment initiated on Cloudflare Pages (${projectName})` },
            { tag: "INFO", message: `Cloudflare deployment tracked (${deployResult.deployId})` }
        ]);

        const waitSync = shouldWaitForCompletion(req);
        const liveState = waitSync
            ? await waitForCloudflareDeployment(projectName, deployResult.deployId)
            : await syncCloudflareDeploymentState(projectName, deployResult.deployId);

        if (!CLOUDFLARE_TERMINAL_STATUSES.has(liveState.status)) {
            startCloudflareDeploymentMonitor(projectName, deployResult.deployId);
        }

        const updatedRecord = getCloudflareRecord(projectName, deployResult.deployId) || record;
        const nextRetryToken = createRetryToken({
            org,
            name: linked.repoName,
            repositoryId: verifiedRepoId,
            provider: "cloudflare",
            cloudflareProjectName: projectDetails.projectName,
            cloudflareProjectId: projectDetails.projectId,
            issuedAt: Date.now()
        });

        const failed =
            liveState.status === "build_failed" ||
            liveState.status === "deployment_failed" ||
            liveState.status === "cancelled";

        const statusCode = failed
            ? 502
            : CLOUDFLARE_TERMINAL_STATUSES.has(liveState.status)
                ? 200
                : 202;

        const trackedProject = req.project || null;
        if (trackedProject && projectDetails.liveUrl && projectDetails.liveUrl !== (trackedProject.providers?.cloudflare?.liveUrl || null)) {
            try {
                await defaultProjectService.persistCloudflareProvider({
                    projectId: trackedProject.id,
                    userId: req.user.id,
                    role: req.user.role,
                    cfProjectId: projectDetails.projectId || trackedProject.providers?.cloudflare?.projectId || null,
                    cfProjectName: projectDetails.projectName || projectName,
                    liveUrl: projectDetails.liveUrl
                });
            } catch {
                // Non-fatal metadata refresh on retry
            }
        }

        return res.status(statusCode).json(
            buildCloudflareResponse({
                success: !failed,
                projectId: trackedProject ? trackedProject.id : null,
                projectName: linked.repoName,
                framework: updatedRecord.framework,
                githubRepoUrl: linked.githubRepoUrl,
                repositoryId: verifiedRepoId,
                cloudflareProjectId: projectDetails.projectId,
                cloudflareProjectName: projectDetails.projectName,
                deployId: deployResult.deployId,
                status: liveState.status,
                rawStatus: liveState.rawStatus,
                liveUrl: liveState.liveUrl || projectDetails.liveUrl,
                deploymentUrl: liveState.deploymentUrl || deployResult.deploymentUrl,
                logs: updatedRecord.logs,
                retryToken: nextRetryToken,
                error: liveState.error || null
            })
        );
    } catch (error) {
        return sendErrorResponse(res, error);
    } finally {
        if (lockAcquiredFor) {
            releaseCloudflareProjectLock(lockAcquiredFor);
        }
    }
};

/**
 * POST /api/projects/cloudflare/:projectName/redeploy
 * Uploads updated ZIP source code to the existing GitHub repository, updates build settings if needed, and deploys on the existing Cloudflare Pages project.
 */
export const redeployCloudflareProject = async (req, res) => {
    const startTime = Date.now();
    const uploadDir = req.uploadContext ? req.uploadContext.uploadDir : null;
    const extractDir = req.uploadContext ? req.uploadContext.extractDir : null;

    let lockAcquiredFor = null;
    let responseStatus = 500;
    let responseBody = null;

    try {
        if (req.project && req.project.deletion?.cleanupStatus === "processing") {
            throw new ValidationError(
                "A deletion cleanup operation is currently in progress for this project.",
                409,
                "PROJECT_DELETION_IN_PROGRESS"
            );
        }
        if (req.project && req.project.status === "archived") {
            throw new ValidationError(
                "Archived projects cannot be redeployed. Restore the project first.",
                409,
                "PROJECT_ARCHIVED"
            );
        }
        if (
            req.project?.sourceUpdate &&
            (["processing", "db_pending"].includes(req.project.sourceUpdate.status) ||
                Boolean(req.project.sourceUpdate.pendingCommitSha))
        ) {
            throw new ValidationError(
                "A source update is currently in progress or pending recovery for this project.",
                409,
                "SOURCE_UPDATE_IN_PROGRESS"
            );
        }

        const { projectName } = req.params;
        if (!isValidCloudflareProjectName(projectName)) {
            throw new ValidationError(
                "Invalid Cloudflare Pages project name format.",
                400,
                "INVALID_CLOUDFLARE_PROJECT_NAME"
            );
        }

        if (!req.file) {
            throw new ValidationError(
                "Missing ZIP file. Upload a .zip archive under form field 'file'.",
                400,
                "MISSING_ZIP_FILE"
            );
        }

        getCloudflareConfig();
        acquireCloudflareProjectLock(projectName);
        lockAcquiredFor = projectName;

        const projectDetails = await getPagesProject(projectName);
        const org = process.env.GITHUB_ORG ? process.env.GITHUB_ORG.trim() : null;
        const linked = resolveLinkedGitHubRepo(projectDetails, org);

        const rawName = req.body && typeof req.body.name === "string" && req.body.name.trim()
            ? req.body.name.trim()
            : linked.repoName;

        if (!isValidRepoName(rawName)) {
            throw new ValidationError(
                "Invalid repository name.",
                400,
                "INVALID_REPOSITORY_NAME"
            );
        }

        if (rawName.toLowerCase() !== linked.repoName.toLowerCase()) {
            throw new ValidationError(
                "Project name does not match the repository linked to this Cloudflare Pages project.",
                403,
                "REPOSITORY_PROJECT_MISMATCH"
            );
        }

        const retryToken = extractRetryToken(req);
        if (retryToken) {
            verifyCloudflareRetryToken(retryToken, linked.repoName, projectName);
        }

        const repoDetails = await getRepository(linked.repoName);

        // 1. Extract & validate updated ZIP + framework
        const extraction = await extractAndValidateZip(req.file.path, extractDir);
        const frameworkInfo = resolveCloudflareFramework(extraction.files, req.body);

        // 2. Push updated commit to existing GitHub repository
        const branch = projectDetails.productionBranch || repoDetails.defaultBranch || "main";
        const uploadResult = await uploadFilesToRepository(
            linked.repoName,
            extraction.files,
            branch,
            "Update project source via DeployMind"
        );

        const trackedProject = req.project || null;
        if (trackedProject) {
            await defaultProjectService.persistGitHubCommit({
                projectId: trackedProject.id,
                userId: req.user.id,
                role: req.user.role,
                commitSha: uploadResult.commitSha,
                defaultBranch: branch,
                status: "active"
            });
            if (trackedProject.github?.repositoryId) {
                try {
                    await createProjectVersion({
                        projectId: trackedProject.id,
                        userId: req.user.id,
                        role: req.user.role,
                        repositoryId: trackedProject.github.repositoryId,
                        commitSha: uploadResult.commitSha,
                        previousCommitSha: trackedProject.github.lastCommitSha || null,
                        treeSha: uploadResult.treeSha || null,
                        branch,
                        source: "updated_upload",
                        versionMessage: "Updated source uploaded via Cloudflare redeploy",
                        uploadedZipFilename: req.file?.originalname || null,
                        uploadedFilesCount: uploadResult.uploadedFilesCount
                    });
                } catch (versionErr) {
                    console.warn(
                        "[Cloudflare Redeploy] Version persistence warning:",
                        versionErr?.code || versionErr?.name || "VersionError"
                    );
                }
            }
            await defaultProjectService.persistCloudflareProvider({
                projectId: trackedProject.id,
                userId: req.user.id,
                role: req.user.role,
                cfProjectId: projectDetails.projectId || trackedProject.providers?.cloudflare?.projectId || null,
                cfProjectName: projectDetails.projectName || projectName,
                liveUrl: projectDetails.liveUrl || trackedProject.providers?.cloudflare?.liveUrl || null,
                frameworkInfo
            });
        }

        // 3. Update Cloudflare Pages build settings & trigger/track deployment
        const updatedProject = await updatePagesProjectBuildConfig(projectName, {
            branch,
            buildCommand: frameworkInfo.buildCommand,
            outputDir: frameworkInfo.outputDir,
            rootDir: frameworkInfo.rootDir
        });

        const deployResult = await resolveOrTriggerDeployment({
            projectName,
            projectDetails: updatedProject,
            branch,
            commitSha: uploadResult.commitSha,
            forceTrigger: true
        });

        const record = createOrUpdateCloudflareRecord({
            cloudflareProjectId: updatedProject.projectId,
            cloudflareProjectName: updatedProject.projectName,
            deployId: deployResult.deployId,
            projectName: linked.repoName,
            framework: frameworkInfo.framework,
            githubRepoUrl: linked.githubRepoUrl,
            repositoryId: repoDetails.repositoryId,
            branch,
            visibility: repoDetails.visibility,
            status: deployResult.status,
            rawStatus: deployResult.rawStatus,
            liveUrl: updatedProject.liveUrl,
            deploymentUrl: deployResult.deploymentUrl
        });

        appendCloudflareProgressLogs(projectName, deployResult.deployId, [
            { tag: "INFO", message: "Updated project ZIP uploaded and validated" },
            { tag: "INFO", message: `Framework detected (${frameworkInfo.framework})` },
            { tag: "INFO", message: `Source code pushed (${uploadResult.uploadedFilesCount} files, commit ${uploadResult.commitSha.slice(0, 7)})` },
            { tag: "INFO", message: `Cloudflare redeployment tracked (${deployResult.deployId})` }
        ]);

        const waitSync = shouldWaitForCompletion(req);
        const liveState = waitSync
            ? await waitForCloudflareDeployment(projectName, deployResult.deployId)
            : await syncCloudflareDeploymentState(projectName, deployResult.deployId);

        if (!CLOUDFLARE_TERMINAL_STATUSES.has(liveState.status)) {
            startCloudflareDeploymentMonitor(projectName, deployResult.deployId);
        }

        const updatedRecord = getCloudflareRecord(projectName, deployResult.deployId) || record;
        const nextRetryToken = createRetryToken({
            org,
            name: linked.repoName,
            repositoryId: repoDetails.repositoryId,
            provider: "cloudflare",
            cloudflareProjectName: updatedProject.projectName,
            cloudflareProjectId: updatedProject.projectId,
            issuedAt: Date.now()
        });

        const failed =
            liveState.status === "build_failed" ||
            liveState.status === "deployment_failed" ||
            liveState.status === "cancelled";

        responseStatus = failed
            ? 502
            : CLOUDFLARE_TERMINAL_STATUSES.has(liveState.status)
                ? 200
                : 202;

        responseBody = {
            ...buildCloudflareResponse({
                success: !failed,
                projectId: trackedProject ? trackedProject.id : null,
                projectName: linked.repoName,
                framework: frameworkInfo.framework,
                githubRepoUrl: linked.githubRepoUrl,
                repositoryId: repoDetails.repositoryId,
                cloudflareProjectId: updatedProject.projectId,
                cloudflareProjectName: updatedProject.projectName,
                deployId: deployResult.deployId,
                status: liveState.status,
                rawStatus: liveState.rawStatus,
                liveUrl: liveState.liveUrl || updatedProject.liveUrl,
                deploymentUrl: liveState.deploymentUrl || deployResult.deploymentUrl,
                buildConfig: buildConfigSummary(frameworkInfo),
                logs: updatedRecord.logs,
                retryToken: nextRetryToken,
                error: liveState.error || null,
                durationMs: Date.now() - startTime
            }),
            ...(failed ? { code: "CLOUDFLARE_DEPLOYMENT_FAILED", message: liveState.error || "Cloudflare redeployment failed." } : {})
        };
    } catch (error) {
        responseStatus = error.status || 500;
        responseBody = {
            success: false,
            code: error.code || "CLOUDFLARE_REDEPLOY_FAILED",
            message: error.message || "Cloudflare redeployment failed.",
            provider: "cloudflare",
            error: error.message || "Cloudflare redeployment failed.",
            durationMs: Date.now() - startTime
        };

        if (error.details !== undefined) {
            responseBody.details = error.details;
        }
    } finally {
        if (lockAcquiredFor) {
            releaseCloudflareProjectLock(lockAcquiredFor);
        }
        await cleanupPaths(uploadDir, extractDir);
    }

    return res.status(responseStatus).json(responseBody);
};
