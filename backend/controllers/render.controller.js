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
    getRenderConfig,
    createStaticSiteService,
    getServiceDetails,
    triggerDeploy,
    syncDeploymentState,
    startDeploymentMonitor,
    RenderServiceError
} from "../services/render.service.js";
import { createProjectVersion } from "../services/projectVersion.service.js";
import {
    createOrUpdateRenderRecord,
    getRenderRecord,
    appendRenderProgressLogs,
    getIncrementalRenderLogs
} from "../services/renderDeploymentLog.service.js";
import * as defaultProjectService from "../services/project.service.js";

const isValidRenderServiceId = (serviceId) => (
    typeof serviceId === "string" && /^srv-[a-zA-Z0-9_-]{4,64}$/.test(serviceId)
);

const isValidRenderDeployId = (deployId) => (
    typeof deployId === "string" && /^dep-[a-zA-Z0-9_-]{4,64}$/.test(deployId)
);

const normalizeGitHubRepoUrl = (url) => {
    if (typeof url !== "string") {
        return "";
    }
    return url.trim().replace(/\.git$/i, "").replace(/\/+$/, "").toLowerCase();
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

const extractRetryToken = (req) => {
    const bodyToken = req.body && typeof req.body.retryToken === "string"
        ? req.body.retryToken.trim()
        : "";
    return bodyToken || req.get("x-retry-token") || null;
};

const resolveLinkedRepoName = (serviceDetails, org) => {
    const linkedRepoName = extractRepoNameFromGitHubUrl(serviceDetails.repo, org);
    if (!linkedRepoName) {
        throw new RenderServiceError(
            "Render service is not linked to a repository in the configured GitHub organization.",
            403,
            "REPOSITORY_SERVICE_MISMATCH"
        );
    }
    return linkedRepoName;
};

const verifyRenderRetryToken = (retryToken, expectedName, expectedServiceId = null) => {
    const payload = verifyRetryToken(retryToken, expectedName);
    if (payload.provider && payload.provider !== "render") {
        throw new ValidationError(
            "Retry token does not belong to a Render deployment.",
            403,
            "INVALID_RETRY_TOKEN"
        );
    }
    if (expectedServiceId && payload.serviceId && payload.serviceId !== expectedServiceId) {
        throw new ValidationError(
            "Retry token does not belong to this Render service.",
            403,
            "INVALID_RETRY_TOKEN"
        );
    }
    return payload;
};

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

const buildConfigSummary = (frameworkInfo) => ({
    serviceType: frameworkInfo.serviceType,
    packageManager: frameworkInfo.packageManager,
    buildCommand: frameworkInfo.buildCommand,
    publishPath: frameworkInfo.publishPath,
    rootDir: frameworkInfo.rootDir
});

const buildRenderResponse = ({
    success = true,
    projectId = null,
    projectName,
    framework,
    githubRepoUrl,
    repositoryId = null,
    serviceId = null,
    deployId = null,
    status,
    rawStatus = null,
    liveUrl = null,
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
        provider: "render",
        githubRepoUrl,
        repositoryId,
        serviceId,
        deployId,
        status,
        rawStatus,
        liveUrl,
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
        code: error.code || "DEPLOYMENT_ERROR",
        message: error.message || "Deployment request failed.",
        ...extra
    };

    if (error.details !== undefined) {
        payload.details = error.details;
    }

    return res.status(status).json(payload);
};

const ensureTrackedRecord = async (serviceId, deployId, serviceDetails) => {
    let record = getRenderRecord(serviceId, deployId);
    if (record) {
        return record;
    }

    const org = process.env.GITHUB_ORG ? process.env.GITHUB_ORG.trim() : null;
    const inferredName = extractRepoNameFromGitHubUrl(serviceDetails.repo, org) || serviceDetails.name;

    record = createOrUpdateRenderRecord({
        serviceId,
        deployId,
        projectName: inferredName,
        githubRepoUrl: serviceDetails.repo,
        branch: serviceDetails.branch || "main",
        liveUrl: serviceDetails.liveUrl || null,
        status: "created",
        rawStatus: "created"
    });

    return record;
};

const SUPPORTED_RENDER_FRAMEWORKS = getSupportedFrameworkNames("render");
const SUPPORTED_RENDER_FRAMEWORKS_MESSAGE = getUnsupportedFrameworksMessage("render");

const UNTRUSTED_DEPLOY_BODY_FIELDS = new Set([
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

const parseDeployProjectRequest = (rawBody) => {
    const body = ensurePlainProjectBody(rawBody);
    const keys = Object.keys(body);

    const untrustedFound = keys.filter((k) => UNTRUSTED_DEPLOY_BODY_FIELDS.has(k));
    if (untrustedFound.length > 0) {
        throw new ValidationError(
            `Client cannot supply repository, provider, or ownership field(s): ${untrustedFound.join(", ")}. Pass only { projectId }.`,
            403,
            "UNTRUSTED_DEPLOYMENT_FIELD",
            { rejectedFields: untrustedFound }
        );
    }

    const unexpectedFound = keys.filter((k) => k !== "projectId");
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

const resolveStoredRenderConfig = (project) => {
    const framework = typeof project.detectedFramework === "string"
        ? project.detectedFramework.trim()
        : "";
    if (!framework) {
        throw new ValidationError(
            "Project framework and build configuration are missing. Run analysis or update buildConfig before deploying to Render.",
            400,
            "MISSING_BUILD_CONFIGURATION"
        );
    }

    if (!SUPPORTED_RENDER_FRAMEWORKS.has(framework)) {
        throw new ValidationError(
            SUPPORTED_RENDER_FRAMEWORKS_MESSAGE,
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
    const publishPath = rawOutput.trim()
        ? sanitizeRelativePath(rawOutput, { allowDot: true, allowEmpty: false })
        : null;
    if (!publishPath) {
        throw new ValidationError(
            `Framework "${framework}" requires a valid outputDir in project buildConfig.`,
            400,
            "MISSING_BUILD_CONFIGURATION"
        );
    }

    let buildCommand = "";
    if (!isStaticHtml) {
        const storedBuild = typeof cfg.buildCommand === "string" ? cfg.buildCommand.trim() : "";
        const storedInstall = typeof cfg.installCommand === "string" ? cfg.installCommand.trim() : "";
        if (!storedBuild) {
            throw new ValidationError(
                `Framework "${framework}" requires a buildCommand in project buildConfig before deploying to Render.`,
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
        if (storedInstall && !isSafeCommandString(storedInstall, { allowEmpty: true, allowChainedAnd: true })) {
            throw new ValidationError(
                "Stored installCommand is invalid or unsafe.",
                400,
                "INVALID_BUILD_CONFIGURATION"
            );
        }

        buildCommand = storedInstall && !storedBuild.includes("&&")
            ? `${storedInstall} && ${storedBuild}`
            : storedBuild;
    }

    return {
        framework,
        serviceType: "static_site",
        packageManager: cfg.packageManager || null,
        buildCommand,
        publishPath,
        rootDir
    };
};

const verifyProjectReadyForDeployment = async (project) => {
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
    if (!gh || !Number.isInteger(gh.repositoryId) || !gh.repositoryUrl || !gh.name) {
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

    // Verify repository accessibility without modifying its visibility
    let repoInfo;
    try {
        repoInfo = await getRepository(gh.name);
    } catch (error) {
        if (error.status === 404 || error.status === 403) {
            throw new ValidationError(
                `GitHub repository "${gh.name}" is not accessible (${error.message}). Verify repository existence and provider authorization; repository visibility will not be changed automatically.`,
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
 * POST /api/projects/render/deploy
 * Manually triggers Render Static Site deployment using an existing MongoDB projectId
 * whose source code has already been uploaded to GitHub. No ZIP upload required.
 */
export const deployRender = async (req, res) => {
    const startTime = Date.now();
    const timelineEvents = [];
    let projectRecord = null;
    let renderConfig = null;
    let renderResult = null;
    let reusedService = false;

    try {
        if (!req.user || !req.user.id) {
            throw new ValidationError(
                "Authentication required. Provide a valid Bearer access token.",
                401,
                "AUTHENTICATION_REQUIRED"
            );
        }

        // 1. Validate JSON body strictly ({ projectId } only — reject untrusted overrides)
        const projectId = parseDeployProjectRequest(req.body);

        // Fail fast if Render credentials are missing
        getRenderConfig();

        // 2. Fetch project from MongoDB & verify ownership
        projectRecord = await defaultProjectService.getProjectByIdForUser({
            projectId,
            userId: req.user.id,
            role: req.user.role
        });

        // 3. Reject archived/incomplete projects and verify GitHub repository metadata & access
        const repoInfo = await verifyProjectReadyForDeployment(projectRecord);
        const gh = projectRecord.github;
        const branch = gh.defaultBranch || repoInfo.defaultBranch || "main";
        timelineEvents.push({
            tag: "INFO",
            timestamp: new Date().toISOString(),
            message: `Using existing GitHub repository (${gh.owner || repoInfo.owner}/${gh.name}@${gh.lastCommitSha.slice(0, 7)})`
        });

        // 4. Validate stored framework & buildConfig for Render compatibility (no AI calls, no guessing)
        renderConfig = resolveStoredRenderConfig(projectRecord);
        timelineEvents.push({
            tag: "INFO",
            timestamp: new Date().toISOString(),
            message: `Validated stored Render configuration (${renderConfig.framework})`
        });

        // 5. Reuse existing Render service if already linked; otherwise create one with autoDeployTrigger: "off"
        const existingServiceId = projectRecord.providers &&
            projectRecord.providers.render &&
            projectRecord.providers.render.serviceId
            ? projectRecord.providers.render.serviceId
            : null;

        if (existingServiceId) {
            const existingService = await getServiceDetails(existingServiceId);
            const expectedUrl = normalizeGitHubRepoUrl(gh.repositoryUrl);
            const actualUrl = normalizeGitHubRepoUrl(existingService.repo);
            if (actualUrl && expectedUrl && actualUrl !== expectedUrl) {
                throw new RenderServiceError(
                    "Existing Render service repository does not match this project.",
                    403,
                    "RENDER_OWNERSHIP_MISMATCH"
                );
            }

            const triggered = await triggerDeploy(existingServiceId, {
                clearCache: "do_not_clear",
                commitId: gh.lastCommitSha
            });

            renderResult = {
                ...existingService,
                ...triggered
            };
            reusedService = true;
            timelineEvents.push({
                tag: "INFO",
                timestamp: new Date().toISOString(),
                message: `Reusing existing Render service (${renderResult.serviceId})`
            });
        } else {
            timelineEvents.push({
                tag: "INFO",
                timestamp: new Date().toISOString(),
                message: "Render service creation initiated (manual deploy mode)"
            });

            renderResult = await createStaticSiteService({
                name: gh.name,
                repoUrl: gh.repositoryUrl,
                branch,
                rootDir: renderConfig.rootDir,
                buildCommand: renderConfig.buildCommand,
                publishPath: renderConfig.publishPath
            });
        }

        timelineEvents.push({
            tag: "INFO",
            timestamp: new Date().toISOString(),
            message: `Deployment initiated (${renderResult.deployId}, status: ${renderResult.status || "created"})`
        });

        // 6. Save ONLY Render provider metadata inside the existing Project document
        projectRecord = await defaultProjectService.persistRenderProvider({
            projectId: projectRecord.id,
            userId: req.user.id,
            role: req.user.role,
            serviceId: renderResult.serviceId,
            serviceName: renderResult.name || gh.name,
            liveUrl: renderResult.liveUrl || null
        });

        // 7. Track status/logs in existing deployment tracker (no Redis/BullMQ)
        const record = createOrUpdateRenderRecord({
            serviceId: renderResult.serviceId,
            deployId: renderResult.deployId,
            buildId: renderResult.buildId || null,
            projectName: gh.name,
            framework: renderConfig.framework,
            githubRepoUrl: gh.repositoryUrl,
            repositoryId: gh.repositoryId,
            branch,
            visibility: projectRecord.visibility,
            status: renderResult.status || "created",
            rawStatus: renderResult.rawStatus || "created",
            liveUrl: renderResult.liveUrl || null
        });

        appendRenderProgressLogs(renderResult.serviceId, renderResult.deployId, timelineEvents);
        startDeploymentMonitor(renderResult.serviceId, renderResult.deployId);

        const nextRetryToken = createRetryToken({
            org: gh.owner || repoInfo.owner,
            name: gh.name,
            repositoryId: gh.repositoryId,
            provider: "render",
            serviceId: renderResult.serviceId,
            issuedAt: Date.now()
        });

        return res.status(202).json({
            ...buildRenderResponse({
                success: true,
                projectId: projectRecord.id,
                projectName: projectRecord.name,
                framework: renderConfig.framework,
                githubRepoUrl: gh.repositoryUrl,
                repositoryId: gh.repositoryId,
                serviceId: renderResult.serviceId,
                deployId: renderResult.deployId,
                status: record.status,
                rawStatus: record.rawStatus,
                liveUrl: record.liveUrl,
                buildConfig: buildConfigSummary(renderConfig),
                logs: record.logs,
                retryToken: nextRetryToken,
                error: null,
                durationMs: Date.now() - startTime
            }),
            repositoryUrl: gh.repositoryUrl,
            reusedService
        });
    } catch (error) {
        const durationMs = Date.now() - startTime;

        if (renderResult && renderResult.serviceId) {
            return res.status(error.status || 502).json({
                ...buildRenderResponse({
                    success: false,
                    projectId: projectRecord ? projectRecord.id : null,
                    projectName: projectRecord ? projectRecord.name : null,
                    framework: renderConfig ? renderConfig.framework : null,
                    githubRepoUrl: projectRecord?.github?.repositoryUrl || null,
                    repositoryId: projectRecord?.github?.repositoryId || null,
                    serviceId: renderResult.serviceId,
                    deployId: renderResult.deployId || null,
                    status: "failed",
                    liveUrl: renderResult.liveUrl || null,
                    logs: formatTimelineLogs(timelineEvents),
                    error: error.message,
                    durationMs
                }),
                code: error.code || "DEPLOYMENT_FAILED",
                message: error.message,
                servicePreserved: true,
                ...(error.details !== undefined ? { details: error.details } : {})
            });
        }

        const payload = {
            success: false,
            code: error.code || "DEPLOYMENT_FAILED",
            message: error.message || "Render deployment failed.",
            provider: "render",
            framework: renderConfig ? renderConfig.framework : null,
            logs: formatTimelineLogs(timelineEvents),
            error: error.message || "Render deployment failed.",
            durationMs
        };
        if (projectRecord) {
            payload.projectId = projectRecord.id;
        }
        if (error.details !== undefined) {
            payload.details = error.details;
        }
        return res.status(error.status || 500).json(payload);
    }
};

/**
 * GET /api/projects/render/:serviceId/:deployId/status
 */
export const getRenderDeploymentStatus = async (req, res) => {
    try {
        const { serviceId, deployId } = req.params;

        if (!isValidRenderServiceId(serviceId) || !isValidRenderDeployId(deployId)) {
            return sendErrorResponse(
                res,
                new ValidationError(
                    "Invalid Render serviceId or deployId format.",
                    400,
                    "INVALID_DEPLOYMENT_IDENTIFIER"
                )
            );
        }

        const serviceDetails = await getServiceDetails(serviceId);
        const record = await ensureTrackedRecord(serviceId, deployId, serviceDetails);
        const liveState = await syncDeploymentState(serviceId, deployId);
        const updatedRecord = getRenderRecord(serviceId, deployId) || record;

        return res.status(200).json(
            buildRenderResponse({
                success: true,
                projectName: updatedRecord.projectName || serviceDetails.name,
                framework: updatedRecord.framework,
                githubRepoUrl: updatedRecord.githubRepoUrl || serviceDetails.repo,
                repositoryId: updatedRecord.repositoryId,
                serviceId,
                deployId,
                status: liveState.status,
                rawStatus: liveState.rawStatus,
                liveUrl: liveState.liveUrl || serviceDetails.liveUrl || null,
                logs: updatedRecord.logs,
                error: liveState.error || null
            })
        );
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

/**
 * GET /api/projects/render/:serviceId/:deployId/logs
 */
export const getRenderDeploymentLogs = async (req, res) => {
    try {
        const { serviceId, deployId } = req.params;
        const { afterSequence = 0, since = null } = req.query || {};

        if (!isValidRenderServiceId(serviceId) || !isValidRenderDeployId(deployId)) {
            return sendErrorResponse(
                res,
                new ValidationError(
                    "Invalid Render serviceId or deployId format.",
                    400,
                    "INVALID_DEPLOYMENT_IDENTIFIER"
                )
            );
        }

        const serviceDetails = await getServiceDetails(serviceId);
        await ensureTrackedRecord(serviceId, deployId, serviceDetails);

        await syncDeploymentState(serviceId, deployId);

        const logPayload = getIncrementalRenderLogs(serviceId, deployId, {
            afterSequence,
            since
        });

        return res.status(200).json({
            success: true,
            provider: "render",
            ...logPayload
        });
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

/**
 * GET /api/projects/render/:serviceId/details
 */
export const getRenderServiceDetails = async (req, res) => {
    try {
        const { serviceId } = req.params;

        if (!isValidRenderServiceId(serviceId)) {
            return sendErrorResponse(
                res,
                new ValidationError(
                    "Invalid Render serviceId format.",
                    400,
                    "INVALID_SERVICE_IDENTIFIER"
                )
            );
        }

        const serviceDetails = await getServiceDetails(serviceId);

        return res.status(200).json({
            success: true,
            provider: "render",
            serviceId: serviceDetails.serviceId,
            name: serviceDetails.name,
            type: serviceDetails.type,
            githubRepoUrl: serviceDetails.repo,
            branch: serviceDetails.branch,
            rootDir: serviceDetails.rootDir,
            autoDeployTrigger: serviceDetails.autoDeployTrigger,
            buildCommand: serviceDetails.buildCommand,
            publishPath: serviceDetails.publishPath,
            liveUrl: serviceDetails.liveUrl,
            dashboardUrl: serviceDetails.dashboardUrl,
            createdAt: serviceDetails.createdAt,
            updatedAt: serviceDetails.updatedAt
        });
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

/**
 * POST /api/projects/render/:serviceId/retry
 * Retries deployment using the existing Render service without creating duplicate repos/services.
 */
export const retryRenderDeployment = async (req, res) => {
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

        const { serviceId } = req.params;
        if (!isValidRenderServiceId(serviceId)) {
            return sendErrorResponse(
                res,
                new ValidationError(
                    "Invalid Render serviceId format.",
                    400,
                    "INVALID_SERVICE_IDENTIFIER"
                )
            );
        }

        const body = req.body || {};
        const clearCache = body.clearCache === "do_not_clear" ? "do_not_clear" : "clear";
        const retryToken = extractRetryToken(req);

        const serviceDetails = await getServiceDetails(serviceId);
        const org = process.env.GITHUB_ORG ? process.env.GITHUB_ORG.trim() : null;
        const linkedRepoName = resolveLinkedRepoName(serviceDetails, org);

        const requestedName = typeof body.name === "string" && body.name.trim()
            ? body.name.trim()
            : linkedRepoName;

        if (requestedName.toLowerCase() !== linkedRepoName.toLowerCase()) {
            throw new ValidationError(
                "Requested project name does not match the repository linked to this Render service.",
                403,
                "REPOSITORY_SERVICE_MISMATCH"
            );
        }

        let verifiedRepoId = null;
        if (retryToken) {
            const payload = verifyRenderRetryToken(retryToken, linkedRepoName, serviceId);
            verifiedRepoId = payload.repositoryId;
        } else {
            const repoInfo = await getRepository(linkedRepoName);
            verifiedRepoId = repoInfo.repositoryId;
        }

        const deployResult = await triggerDeploy(serviceId, { clearCache });

        const trackedProject = req.project || null;
        if (trackedProject && serviceDetails.liveUrl && serviceDetails.liveUrl !== (trackedProject.providers?.render?.liveUrl || null)) {
            try {
                await defaultProjectService.persistRenderProvider({
                    projectId: trackedProject.id,
                    userId: req.user.id,
                    role: req.user.role,
                    serviceId,
                    serviceName: serviceDetails.name || trackedProject.providers?.render?.serviceName || linkedRepoName,
                    liveUrl: serviceDetails.liveUrl
                });
            } catch {
                // Non-fatal metadata refresh on retry
            }
        }

        const record = createOrUpdateRenderRecord({
            serviceId,
            deployId: deployResult.deployId,
            buildId: deployResult.buildId || null,
            projectName: linkedRepoName,
            githubRepoUrl: serviceDetails.repo,
            repositoryId: verifiedRepoId,
            branch: serviceDetails.branch || "main",
            status: deployResult.status || "queued",
            rawStatus: deployResult.rawStatus || "queued",
            liveUrl: serviceDetails.liveUrl || null
        });

        appendRenderProgressLogs(serviceId, deployResult.deployId, [
            { tag: "INFO", message: `Retry deployment initiated on Render service (${serviceId})` },
            { tag: "INFO", message: `Deployment queued (${deployResult.deployId})` }
        ]);

        startDeploymentMonitor(serviceId, deployResult.deployId);

        const nextRetryToken = createRetryToken({
            org,
            name: linkedRepoName,
            repositoryId: verifiedRepoId,
            provider: "render",
            serviceId,
            issuedAt: Date.now()
        });

        return res.status(202).json(
            buildRenderResponse({
                success: true,
                projectId: trackedProject ? trackedProject.id : null,
                projectName: linkedRepoName,
                framework: record.framework,
                githubRepoUrl: serviceDetails.repo,
                repositoryId: verifiedRepoId,
                serviceId,
                deployId: deployResult.deployId,
                status: record.status,
                rawStatus: record.rawStatus,
                liveUrl: serviceDetails.liveUrl || null,
                logs: record.logs,
                retryToken: nextRetryToken,
                error: null
            })
        );
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

/**
 * POST /api/projects/render/:serviceId/redeploy
 * Uploads updated ZIP source code to the existing GitHub repository and triggers Render redeployment.
 */
export const redeployRenderProject = async (req, res) => {
    const startTime = Date.now();
    const uploadDir = req.uploadContext ? req.uploadContext.uploadDir : null;
    const extractDir = req.uploadContext ? req.uploadContext.extractDir : null;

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

        const { serviceId } = req.params;
        if (!isValidRenderServiceId(serviceId)) {
            throw new ValidationError(
                "Invalid Render serviceId format.",
                400,
                "INVALID_SERVICE_IDENTIFIER"
            );
        }

        if (!req.file) {
            throw new ValidationError(
                "Missing ZIP file. Upload a .zip archive under form field 'file'.",
                400,
                "MISSING_ZIP_FILE"
            );
        }

        getRenderConfig();

        const serviceDetails = await getServiceDetails(serviceId);
        const org = process.env.GITHUB_ORG ? process.env.GITHUB_ORG.trim() : null;
        const linkedRepoName = resolveLinkedRepoName(serviceDetails, org);

        const rawName = req.body && typeof req.body.name === "string" && req.body.name.trim()
            ? req.body.name.trim()
            : linkedRepoName;

        if (!isValidRepoName(rawName)) {
            throw new ValidationError(
                "Invalid repository name.",
                400,
                "INVALID_REPOSITORY_NAME"
            );
        }

        if (rawName.toLowerCase() !== linkedRepoName.toLowerCase()) {
            throw new ValidationError(
                "Project name does not match the repository linked to this Render service.",
                403,
                "REPOSITORY_SERVICE_MISMATCH"
            );
        }

        const retryToken = extractRetryToken(req);
        if (retryToken) {
            verifyRenderRetryToken(retryToken, linkedRepoName, serviceId);
        }

        const repoDetails = await getRepository(linkedRepoName);

        // 1. Extract & validate updated ZIP + framework
        const extraction = await extractAndValidateZip(req.file.path, extractDir);
        const frameworkInfo = detectFramework(extraction.files);

        // 2. Push updated commit to existing GitHub repository
        const branch = serviceDetails.branch || repoDetails.defaultBranch || "main";
        const uploadResult = await uploadFilesToRepository(
            linkedRepoName,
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
                        versionMessage: "Updated source uploaded via Render redeploy",
                        uploadedZipFilename: req.file?.originalname || null,
                        uploadedFilesCount: uploadResult.uploadedFilesCount
                    });
                } catch (versionErr) {
                    console.warn(
                        "[Render Redeploy] Version persistence warning:",
                        versionErr?.code || versionErr?.name || "VersionError"
                    );
                }
            }
            await defaultProjectService.persistRenderProvider({
                projectId: trackedProject.id,
                userId: req.user.id,
                role: req.user.role,
                serviceId,
                serviceName: serviceDetails.name || trackedProject.providers?.render?.serviceName || linkedRepoName,
                liveUrl: serviceDetails.liveUrl || trackedProject.providers?.render?.liveUrl || null,
                frameworkInfo
            });
        }

        // 3. Trigger redeployment on the same Render service (preserving live URL)
        const clearCache = req.body && req.body.clearCache === "clear" ? "clear" : "do_not_clear";
        const deployResult = await triggerDeploy(serviceId, {
            clearCache,
            commitId: uploadResult.commitSha
        });

        const record = createOrUpdateRenderRecord({
            serviceId,
            deployId: deployResult.deployId,
            buildId: deployResult.buildId || null,
            projectName: linkedRepoName,
            framework: frameworkInfo.framework,
            githubRepoUrl: serviceDetails.repo || repoDetails.url,
            repositoryId: repoDetails.repositoryId,
            branch,
            visibility: repoDetails.visibility,
            status: deployResult.status || "queued",
            rawStatus: deployResult.rawStatus || "queued",
            liveUrl: serviceDetails.liveUrl || null
        });

        appendRenderProgressLogs(serviceId, deployResult.deployId, [
            { tag: "INFO", message: "Project uploaded successfully" },
            { tag: "INFO", message: `Framework detected (${frameworkInfo.framework})` },
            { tag: "INFO", message: `Source code pushed (${uploadResult.uploadedFilesCount} files, commit ${uploadResult.commitSha.slice(0, 7)})` },
            { tag: "INFO", message: `Redeployment queued (${deployResult.deployId})` }
        ]);

        startDeploymentMonitor(serviceId, deployResult.deployId);

        const nextRetryToken = createRetryToken({
            org,
            name: linkedRepoName,
            repositoryId: repoDetails.repositoryId,
            provider: "render",
            serviceId,
            issuedAt: Date.now()
        });

        responseStatus = 202;
        responseBody = buildRenderResponse({
            success: true,
            projectId: trackedProject ? trackedProject.id : null,
            projectName: linkedRepoName,
            framework: frameworkInfo.framework,
            githubRepoUrl: serviceDetails.repo || repoDetails.url,
            repositoryId: repoDetails.repositoryId,
            serviceId,
            deployId: deployResult.deployId,
            status: record.status,
            rawStatus: record.rawStatus,
            liveUrl: serviceDetails.liveUrl || null,
            buildConfig: buildConfigSummary(frameworkInfo),
            logs: record.logs,
            retryToken: nextRetryToken,
            error: null,
            durationMs: Date.now() - startTime
        });
    } catch (error) {
        responseStatus = error.status || 500;
        responseBody = {
            success: false,
            code: error.code || "REDEPLOY_FAILED",
            message: error.message || "Redeployment failed.",
            provider: "render",
            error: error.message || "Redeployment failed.",
            durationMs: Date.now() - startTime
        };

        if (error.details !== undefined) {
            responseBody.details = error.details;
        }
    } finally {
        await cleanupPaths(uploadDir, extractDir);
    }

    return res.status(responseStatus).json(responseBody);
};
