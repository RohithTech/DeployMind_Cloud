import crypto from "node:crypto";

import { ValidationError } from "../utils/fileValidator.js";

const DEFAULT_CLOUDFLARE_API_URL = "https://api.cloudflare.com/client/v4";
const REQUEST_TIMEOUT_MS = 15000;
const POLL_INTERVAL_MS = 3000;
const DEFAULT_SYNC_WAIT_MS = 120000; // 2 minutes
const RATE_LIMIT_BACKOFF_MS = 10000;
const MAX_MONITOR_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const MAX_TRACKED_DEPLOYMENTS = 200;
const MAX_LOGS_PER_DEPLOYMENT = 5000;

export const CLOUDFLARE_TERMINAL_STATUSES = new Set([
    "live",
    "build_failed",
    "deployment_failed",
    "cancelled",
    "skipped"
]);

const deployments = new Map();
const activeProjectLocks = new Set();

export class CloudflareServiceError extends Error {
    constructor(message, status = 500, code = "CLOUDFLARE_ERROR", details = undefined) {
        super(message);
        this.name = "CloudflareServiceError";
        this.status = status;
        this.code = code;
        if (details !== undefined) {
            this.details = details;
        }
    }
}

export const getCloudflareConfig = () => {
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
        ? process.env.CLOUDFLARE_ACCOUNT_ID.trim()
        : "";
    const apiToken = process.env.CLOUDFLARE_API_TOKEN
        ? process.env.CLOUDFLARE_API_TOKEN.trim()
        : "";
    const rawBaseUrl = process.env.CLOUDFLARE_API_URL
        ? process.env.CLOUDFLARE_API_URL.trim()
        : "";
    const baseUrl = (rawBaseUrl || DEFAULT_CLOUDFLARE_API_URL).replace(/\/+$/, "");

    if (!accountId) {
        throw new CloudflareServiceError(
            "Missing Cloudflare account ID (CLOUDFLARE_ACCOUNT_ID) in environment configuration.",
            500,
            "MISSING_CLOUDFLARE_CREDENTIALS"
        );
    }

    if (!apiToken) {
        throw new CloudflareServiceError(
            "Missing Cloudflare API token (CLOUDFLARE_API_TOKEN) in environment configuration.",
            500,
            "MISSING_CLOUDFLARE_CREDENTIALS"
        );
    }

    if (!/^https?:\/\/.+/i.test(baseUrl)) {
        throw new CloudflareServiceError(
            "Invalid CLOUDFLARE_API_URL in environment configuration.",
            500,
            "INVALID_CLOUDFLARE_CONFIG"
        );
    }

    return { accountId, apiToken, baseUrl };
};

export const normalizeCloudflareProjectName = (rawName) => {
    if (typeof rawName !== "string" || !rawName.trim()) {
        throw new ValidationError(
            "Project name is required.",
            400,
            "INVALID_CLOUDFLARE_PROJECT_NAME"
        );
    }

    const normalized = rawName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 63)
        .replace(/-+$/g, "");

    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(normalized)) {
        throw new ValidationError(
            "Invalid Cloudflare Pages project name. Must contain lowercase letters, numbers, or hyphens and start with a letter or digit.",
            400,
            "INVALID_CLOUDFLARE_PROJECT_NAME"
        );
    }

    return normalized;
};

export const isValidCloudflareProjectName = (projectName) => (
    typeof projectName === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(projectName)
);

export const isValidCloudflareDeployId = (deployId) => (
    typeof deployId === "string" && /^[a-zA-Z0-9-]{8,64}$/.test(deployId)
);

export const acquireCloudflareProjectLock = (projectName) => {
    const key = projectName.toLowerCase();
    if (activeProjectLocks.has(key)) {
        throw new CloudflareServiceError(
            `A Cloudflare deployment for project "${projectName}" is already in progress. Please wait for it to finish or check its status.`,
            409,
            "DUPLICATE_DEPLOYMENT_REQUEST"
        );
    }
    activeProjectLocks.add(key);
};

export const releaseCloudflareProjectLock = (projectName) => {
    if (typeof projectName === "string" && projectName) {
        activeProjectLocks.delete(projectName.toLowerCase());
    }
};

const extractCloudflareErrorInfo = (data) => {
    const errors = Array.isArray(data && data.errors) ? data.errors : [];
    const first = errors[0] || {};
    const messages = errors.map((e) => e && e.message).filter(Boolean);
    const message = messages.length > 0
        ? messages.join("; ")
        : (data && (data.message || data.error)) || "Cloudflare API request failed";
    const codes = errors.map((e) => Number(e && e.code)).filter(Number.isFinite);

    return {
        message,
        primaryCode: Number.isFinite(Number(first.code)) ? Number(first.code) : null,
        codes
    };
};

const classifyCloudflareError = (status, data, headers) => {
    const { message: rawMessage, codes } = extractCloudflareErrorInfo(data);
    const retryAfterHeader = headers ? headers.get("retry-after") : null;
    const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : null;

    if (
        status === 401 ||
        codes.some((c) => c === 10000 || c === 9103 || c === 6003 || c === 6111) ||
        /invalid access token|authentication error|unable to authenticate/i.test(rawMessage)
    ) {
        return new CloudflareServiceError(
            "Cloudflare authentication failed: invalid or expired API token.",
            401,
            "INVALID_CLOUDFLARE_CREDENTIALS"
        );
    }

    if (
        status === 429 ||
        codes.some((c) => c === 10001 || c === 971) ||
        /rate limit|too many requests/i.test(rawMessage)
    ) {
        return new CloudflareServiceError(
            "Cloudflare API rate limit exceeded. Please retry shortly.",
            429,
            "CLOUDFLARE_RATE_LIMIT_EXCEEDED",
            Number.isFinite(retryAfterSec) ? { retryAfterSeconds: retryAfterSec } : undefined
        );
    }

    if (
        codes.some((c) => c === 8000011 || c === 8000014 || c === 8000022) ||
        /github.*(auth|app|install|access|permission|repo|token)|not authorized.*git|unable to access.*repository/i.test(rawMessage)
    ) {
        return new CloudflareServiceError(
            `Cloudflare GitHub authorization failed: ${rawMessage}. Ensure the Cloudflare Pages GitHub App is installed and authorized for the target GitHub organization/repository.`,
            403,
            "CLOUDFLARE_GITHUB_AUTH_ERROR"
        );
    }

    if (status === 403) {
        return new CloudflareServiceError(
            `Insufficient Cloudflare permissions: ${rawMessage}`,
            403,
            "CLOUDFLARE_PERMISSION_DENIED"
        );
    }

    if (
        status === 404 ||
        codes.some((c) => c === 8000007 || c === 8000009)
    ) {
        return new CloudflareServiceError(
            `Cloudflare resource not found: ${rawMessage}`,
            404,
            "CLOUDFLARE_RESOURCE_NOT_FOUND"
        );
    }

    if (
        status === 409 ||
        codes.some((c) => c === 8000002 || c === 8000019) ||
        /already exists|already in use|duplicate|project.*taken/i.test(rawMessage)
    ) {
        return new CloudflareServiceError(
            `Cloudflare Pages project conflict: ${rawMessage}`,
            409,
            "CLOUDFLARE_PROJECT_CONFLICT"
        );
    }

    if (status === 400 || status === 422) {
        return new CloudflareServiceError(
            `Cloudflare request validation failed: ${rawMessage}`,
            status,
            "CLOUDFLARE_VALIDATION_ERROR"
        );
    }

    return new CloudflareServiceError(
        rawMessage,
        status >= 400 ? status : 502,
        "CLOUDFLARE_API_ERROR"
    );
};

const cloudflareRequest = async (endpoint, method = "GET", body = undefined) => {
    const { accountId, apiToken, baseUrl } = getCloudflareConfig();
    const isFormData = typeof FormData !== "undefined" && body instanceof FormData;

    const headers = {
        Authorization: `Bearer ${apiToken}`,
        Accept: "application/json",
        "User-Agent": "DeployMind-Backend"
    };

    if (body !== undefined && !isFormData) {
        headers["Content-Type"] = "application/json";
    }

    let response;
    try {
        response = await fetch(`${baseUrl}/accounts/${encodeURIComponent(accountId)}${endpoint}`, {
            method,
            headers,
            body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    } catch (err) {
        if (err && (err.name === "TimeoutError" || err.name === "AbortError")) {
            throw new CloudflareServiceError(
                "Cloudflare API request timed out.",
                504,
                "CLOUDFLARE_TIMEOUT_ERROR"
            );
        }

        const causeCode = err && err.cause && err.cause.code ? ` (${err.cause.code})` : "";
        throw new CloudflareServiceError(
            `Network error communicating with Cloudflare API${causeCode}.`,
            503,
            "CLOUDFLARE_NETWORK_ERROR"
        );
    }

    const rawText = await response.text();
    let data = null;
    if (rawText) {
        try {
            data = JSON.parse(rawText);
        } catch {
            data = { success: false, message: rawText };
        }
    }

    if (!response.ok || (data && data.success === false)) {
        throw classifyCloudflareError(response.status, data, response.headers);
    }

    return data && data.result !== undefined ? data.result : data;
};

const formatSubdomainUrl = (subdomain) => {
    if (typeof subdomain !== "string" || !subdomain.trim()) {
        return null;
    }
    const trimmed = subdomain.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
};

export const mapCloudflareDeploymentStatus = (deployment) => {
    if (!deployment) {
        return { status: "unknown", rawStatus: "unknown", stage: null, stageStatus: null };
    }

    if (deployment.is_skipped) {
        return {
            status: "skipped",
            rawStatus: "skipped",
            stage: "skipped",
            stageStatus: "skipped"
        };
    }

    const latestStage = deployment.latest_stage || {};
    const stageName = latestStage.name || "queued";
    const stageStatus = latestStage.status || "idle";
    const rawStatus = `${stageName}:${stageStatus}`;

    if (stageStatus === "failure") {
        const failedStatus = stageName === "build" ? "build_failed" : "deployment_failed";
        return { status: failedStatus, rawStatus, stage: stageName, stageStatus };
    }

    if (stageStatus === "canceled") {
        return { status: "cancelled", rawStatus, stage: stageName, stageStatus };
    }

    if (stageName === "deploy" && stageStatus === "success") {
        return { status: "live", rawStatus, stage: stageName, stageStatus };
    }

    if (stageName === "build") {
        return { status: "building", rawStatus, stage: stageName, stageStatus };
    }

    if (stageName === "deploy") {
        return { status: "deploying", rawStatus, stage: stageName, stageStatus };
    }

    return { status: "queued", rawStatus, stage: stageName, stageStatus };
};

const extractLiveUrlFromDeployment = (deployment, project = null) => {
    if (project && project.subdomain) {
        return formatSubdomainUrl(project.subdomain);
    }

    if (project && Array.isArray(project.domains) && project.domains.length > 0) {
        return formatSubdomainUrl(project.domains[0]);
    }

    if (deployment && Array.isArray(deployment.aliases) && deployment.aliases.length > 0) {
        return formatSubdomainUrl(deployment.aliases[0]);
    }

    if (deployment && deployment.project_name) {
        return `https://${deployment.project_name}.pages.dev`;
    }

    return deployment && deployment.url ? deployment.url : null;
};

const normalizeProjectResponse = (project) => {
    if (!project || !project.name) {
        throw new CloudflareServiceError(
            "Unexpected Cloudflare API response: missing Pages project details.",
            502,
            "CLOUDFLARE_INVALID_RESPONSE"
        );
    }

    const sourceConfig = project.source && project.source.config ? project.source.config : {};
    const buildConfig = project.build_config || {};

    return {
        projectId: project.id || project.name,
        projectName: project.name,
        subdomain: project.subdomain || null,
        liveUrl: formatSubdomainUrl(project.subdomain) || `https://${project.name}.pages.dev`,
        domains: Array.isArray(project.domains) ? project.domains : [],
        productionBranch: project.production_branch || sourceConfig.production_branch || "main",
        sourceType: project.source ? project.source.type : null,
        repoOwner: sourceConfig.owner || null,
        repoName: sourceConfig.repo_name || null,
        buildConfig: {
            buildCommand: buildConfig.build_command || "",
            destinationDir: buildConfig.destination_dir || ".",
            rootDir: buildConfig.root_dir || "/"
        },
        latestDeployment: project.latest_deployment
            ? normalizeDeploymentResponse(project.latest_deployment, project)
            : null,
        canonicalDeployment: project.canonical_deployment
            ? normalizeDeploymentResponse(project.canonical_deployment, project)
            : null,
        createdOn: project.created_on || null
    };
};

const normalizeDeploymentResponse = (deployment, project = null) => {
    if (!deployment || !deployment.id) {
        throw new CloudflareServiceError(
            "Unexpected Cloudflare API response: missing deployment identifier.",
            502,
            "CLOUDFLARE_INVALID_RESPONSE"
        );
    }

    const mapped = mapCloudflareDeploymentStatus(deployment);
    const triggerMeta = deployment.deployment_trigger && deployment.deployment_trigger.metadata
        ? deployment.deployment_trigger.metadata
        : {};

    return {
        deployId: deployment.id,
        shortId: deployment.short_id || null,
        projectId: deployment.project_id || (project ? project.id : null) || null,
        projectName: deployment.project_name || (project ? project.name : null) || null,
        environment: deployment.environment || "production",
        status: mapped.status,
        rawStatus: mapped.rawStatus,
        stage: mapped.stage,
        stageStatus: mapped.stageStatus,
        liveUrl: extractLiveUrlFromDeployment(deployment, project),
        deploymentUrl: deployment.url || null,
        aliases: Array.isArray(deployment.aliases) ? deployment.aliases : [],
        branch: triggerMeta.branch || null,
        commitHash: triggerMeta.commit_hash || null,
        commitMessage: triggerMeta.commit_message || null,
        stages: Array.isArray(deployment.stages) ? deployment.stages : [],
        createdOn: deployment.created_on || null,
        modifiedOn: deployment.modified_on || null
    };
};

const buildCloudflareBuildConfigPayload = ({
    buildCommand = "",
    outputDir = ".",
    rootDir = ""
}) => {
    const cleanedRoot = typeof rootDir === "string"
        ? rootDir.trim().replace(/^\/+|\/+$/g, "")
        : "";
    const cleanedDest = typeof outputDir === "string"
        ? outputDir.trim().replace(/^\.\/+/, "").replace(/^\/+|\/+$/g, "")
        : "";

    return {
        build_command: typeof buildCommand === "string" ? buildCommand.trim() : "",
        destination_dir: !cleanedDest || cleanedDest === "." ? "" : cleanedDest,
        root_dir: cleanedRoot || "/"
    };
};

export const getPagesProject = async (projectName) => {
    const project = await cloudflareRequest(
        `/pages/projects/${encodeURIComponent(projectName)}`
    );
    return normalizeProjectResponse(project);
};

export const createPagesProject = async ({
    projectName,
    repoOwner,
    repoName,
    branch = "main",
    buildCommand = "",
    outputDir = ".",
    rootDir = ""
}) => {
    const payload = {
        name: projectName,
        production_branch: branch,
        build_config: buildCloudflareBuildConfigPayload({
            buildCommand,
            outputDir,
            rootDir
        }),
        source: {
            type: "github",
            config: {
                owner: repoOwner,
                repo_name: repoName,
                production_branch: branch,
                pr_comments_enabled: false,
                deployments_enabled: false,
                production_deployments_enabled: false,
                preview_deployment_setting: "none"
            }
        }
    };

    const project = await cloudflareRequest("/pages/projects", "POST", payload);
    return normalizeProjectResponse(project);
};

export const updatePagesProjectBuildConfig = async (
    projectName,
    { branch = null, buildCommand = "", outputDir = ".", rootDir = "" }
) => {
    const payload = {
        build_config: buildCloudflareBuildConfigPayload({
            buildCommand,
            outputDir,
            rootDir
        })
    };

    if (branch) {
        payload.production_branch = branch;
    }

    const project = await cloudflareRequest(
        `/pages/projects/${encodeURIComponent(projectName)}`,
        "PATCH",
        payload
    );
    return normalizeProjectResponse(project);
};

export const listPagesDeployments = async (projectName, { page = 1, perPage = 10 } = {}) => {
    const result = await cloudflareRequest(
        `/pages/projects/${encodeURIComponent(projectName)}/deployments?page=${page}&per_page=${perPage}`
    );

    if (!Array.isArray(result)) {
        return [];
    }

    return result.map((dep) => normalizeDeploymentResponse(dep));
};

export const triggerPagesDeployment = async (projectName, { branch = "main" } = {}) => {
    const form = new FormData();
    if (branch) {
        form.append("branch", branch);
    }

    const deployment = await cloudflareRequest(
        `/pages/projects/${encodeURIComponent(projectName)}/deployments`,
        "POST",
        form
    );
    return normalizeDeploymentResponse(deployment);
};

export const getPagesDeployment = async (projectName, deploymentId) => {
    const deployment = await cloudflareRequest(
        `/pages/projects/${encodeURIComponent(projectName)}/deployments/${encodeURIComponent(deploymentId)}`
    );
    return normalizeDeploymentResponse(deployment);
};

export const retryPagesDeployment = async (projectName, deploymentId) => {
    const deployment = await cloudflareRequest(
        `/pages/projects/${encodeURIComponent(projectName)}/deployments/${encodeURIComponent(deploymentId)}/retry`,
        "POST"
    );
    return normalizeDeploymentResponse(deployment);
};

export const fetchPagesDeploymentLogs = async (projectName, deploymentId) => {
    try {
        const result = await cloudflareRequest(
            `/pages/projects/${encodeURIComponent(projectName)}/deployments/${encodeURIComponent(deploymentId)}/history/logs`
        );

        const rawLines = Array.isArray(result && result.data) ? result.data : [];
        const logs = rawLines
            .map((entry) => {
                const line = entry && entry.line !== undefined ? String(entry.line).trimEnd() : "";
                if (!line) {
                    return null;
                }
                const tsRaw = entry.ts;
                let timestamp;
                if (typeof tsRaw === "number" && Number.isFinite(tsRaw)) {
                    timestamp = new Date(tsRaw > 1e12 ? tsRaw : tsRaw * 1000).toISOString();
                } else if (typeof tsRaw === "string" && tsRaw.trim()) {
                    const parsed = Date.parse(tsRaw);
                    timestamp = Number.isFinite(parsed)
                        ? new Date(parsed).toISOString()
                        : new Date().toISOString();
                } else {
                    timestamp = new Date().toISOString();
                }

                const isErrorLine = /\b(error|failed|fatal|err!)\b/i.test(line);
                return {
                    timestamp,
                    level: isErrorLine ? "error" : "info",
                    tag: "BUILD",
                    message: line
                };
            })
            .filter(Boolean);

        return {
            logsAvailable: logs.length > 0 || Boolean(result && result.includes_container_logs),
            includesContainerLogs: Boolean(result && result.includes_container_logs),
            logs
        };
    } catch (error) {
        if (error.status === 404 || error.status === 400) {
            return {
                logsAvailable: false,
                includesContainerLogs: false,
                logs: []
            };
        }
        throw error;
    }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const ensureProjectMatchesRepo = (projectDetails, expectedOwner, expectedRepoName) => {
    if (projectDetails.sourceType && projectDetails.sourceType !== "github") {
        throw new CloudflareServiceError(
            `Cloudflare Pages project "${projectDetails.projectName}" is not connected to a GitHub repository.`,
            409,
            "CLOUDFLARE_PROJECT_CONFLICT"
        );
    }

    const ownerMatches =
        projectDetails.repoOwner &&
        projectDetails.repoOwner.toLowerCase() === expectedOwner.toLowerCase();
    const repoMatches =
        projectDetails.repoName &&
        projectDetails.repoName.toLowerCase() === expectedRepoName.toLowerCase();

    if (!ownerMatches || !repoMatches) {
        throw new CloudflareServiceError(
            `Cloudflare Pages project "${projectDetails.projectName}" already exists and is linked to a different repository.`,
            409,
            "CLOUDFLARE_PROJECT_CONFLICT"
        );
    }
};

export const ensureOrReusePagesProject = async ({
    projectName,
    repoOwner,
    repoName,
    branch = "main",
    buildCommand = "",
    outputDir = ".",
    rootDir = "",
    allowReuse = false
}) => {
    let existing = null;
    try {
        existing = await getPagesProject(projectName);
    } catch (error) {
        if (error.status !== 404) {
            throw error;
        }
    }

    if (existing) {
        if (!allowReuse) {
            throw new CloudflareServiceError(
                `Cloudflare Pages project "${projectName}" already exists. Use retry or redeploy to update an existing project.`,
                409,
                "CLOUDFLARE_PROJECT_CONFLICT",
                {
                    existingProjectId: existing.projectId,
                    existingProjectName: existing.projectName,
                    existingLiveUrl: existing.liveUrl
                }
            );
        }

        ensureProjectMatchesRepo(existing, repoOwner, repoName);
        const updated = await updatePagesProjectBuildConfig(projectName, {
            branch,
            buildCommand,
            outputDir,
            rootDir
        });

        return {
            project: updated,
            created: false,
            reused: true
        };
    }

    try {
        const created = await createPagesProject({
            projectName,
            repoOwner,
            repoName,
            branch,
            buildCommand,
            outputDir,
            rootDir
        });

        return {
            project: created,
            created: true,
            reused: false
        };
    } catch (error) {
        if (error.code === "CLOUDFLARE_PROJECT_CONFLICT" && allowReuse) {
            const fetched = await getPagesProject(projectName);
            ensureProjectMatchesRepo(fetched, repoOwner, repoName);
            const updated = await updatePagesProjectBuildConfig(projectName, {
                branch,
                buildCommand,
                outputDir,
                rootDir
            });
            return {
                project: updated,
                created: false,
                reused: true
            };
        }
        throw error;
    }
};

export const resolveOrTriggerDeployment = async ({
    projectName,
    projectDetails = null,
    branch = "main",
    commitSha = null,
    forceTrigger = false
}) => {
    if (!forceTrigger && projectDetails && projectDetails.latestDeployment) {
        const latest = projectDetails.latestDeployment;
        if (!commitSha || !latest.commitHash || latest.commitHash === commitSha) {
            return latest;
        }
    }

    // Brief wait so GitHub webhook / project creation auto-deployments appear before triggering manually
    await sleep(1500);
    const recent = await listPagesDeployments(projectName, { perPage: 5 });

    if (commitSha) {
        const matchingCommit = recent.find((dep) => dep.commitHash === commitSha);
        if (matchingCommit) {
            return matchingCommit;
        }
    } else if (!forceTrigger && recent.length > 0) {
        return recent[0];
    }

    return triggerPagesDeployment(projectName, { branch });
};

const makeRecordKey = (projectName, deployId) => `${projectName}:${deployId}`;

const evictOldestRecordIfNeeded = () => {
    if (deployments.size < MAX_TRACKED_DEPLOYMENTS) {
        return;
    }
    const oldestKey = deployments.keys().next().value;
    if (oldestKey) {
        deployments.delete(oldestKey);
    }
};

export const createOrUpdateCloudflareRecord = (record) => {
    const key = makeRecordKey(record.cloudflareProjectName, record.deployId);
    const existing = deployments.get(key);
    const now = new Date().toISOString();

    if (existing) {
        Object.assign(existing, record, { updatedAt: now });
        return existing;
    }

    evictOldestRecordIfNeeded();

    const created = {
        cloudflareProjectId: record.cloudflareProjectId || record.cloudflareProjectName,
        cloudflareProjectName: record.cloudflareProjectName,
        deployId: record.deployId,
        projectId: record.projectId || null,
        userId: record.userId || null,
        targetId: record.targetId || record.cloudflareProjectName,
        versionId: record.versionId || null,
        versionNumber: Number.isInteger(record.versionNumber) ? record.versionNumber : null,
        requestedCommitSha: record.requestedCommitSha || null,
        actualCommitSha: record.actualCommitSha || null,
        projectName: record.projectName || record.cloudflareProjectName,
        framework: record.framework || null,
        provider: "cloudflare",
        githubRepoUrl: record.githubRepoUrl || null,
        repositoryId: record.repositoryId || null,
        branch: record.branch || "main",
        visibility: record.visibility || "private",
        status: record.status || "queued",
        rawStatus: record.rawStatus || "queued:idle",
        liveUrl: record.liveUrl || null,
        productionUrl: record.productionUrl || record.liveUrl || null,
        deploymentUrl: record.deploymentUrl || null,
        startedAt: record.startedAt || now,
        completedAt: record.completedAt || null,
        error: record.error || null,
        logsAvailable: record.logsAvailable !== undefined ? record.logsAvailable : null,
        logsNote: record.logsNote || null,
        logs: [],
        seenLogKeys: new Set(),
        sequenceCounter: 0,
        monitoring: false,
        createdAt: now,
        updatedAt: now
    };

    deployments.set(key, created);
    return created;
};

export const getCloudflareRecord = (projectName, deployId) => (
    deployments.get(makeRecordKey(projectName, deployId)) || null
);

export const hasActiveCloudflareDeploymentForTarget = (projectName) => {
    if (typeof projectName !== "string" || !projectName) {
        return false;
    }
    const normalized = projectName.trim().toLowerCase();
    for (const record of deployments.values()) {
        if (String(record.cloudflareProjectName || "").toLowerCase() !== normalized) continue;
        if (!CLOUDFLARE_TERMINAL_STATUSES.has(String(record.status || "").toLowerCase())) {
            return true;
        }
    }
    return false;
};

export const appendCloudflareLogEntry = (projectName, deployId, entry) => {
    const record = getCloudflareRecord(projectName, deployId);
    if (!record) {
        return null;
    }

    const source = entry.source === "cloudflare" ? "cloudflare" : "deploymind";
    const tag = entry.tag || (source === "cloudflare" ? "BUILD" : "INFO");
    const level = entry.level || (tag === "ERROR" ? "error" : tag === "SUCCESS" ? "success" : "info");
    const timestamp = entry.timestamp || new Date().toISOString();
    const message = String(entry.message || "").trim();

    if (!message) {
        return null;
    }

    const dedupeKey = entry.externalId
        ? `id:${entry.externalId}`
        : `${source}|${tag}|${timestamp}|${message}`;

    if (record.seenLogKeys.has(dedupeKey)) {
        return null;
    }

    record.seenLogKeys.add(dedupeKey);
    record.sequenceCounter += 1;

    const logItem = {
        id: entry.externalId || crypto.randomUUID(),
        sequence: record.sequenceCounter,
        timestamp,
        level,
        source,
        tag,
        message,
        formatted: `[${tag}] ${message}`
    };

    record.logs.push(logItem);
    if (record.logs.length > MAX_LOGS_PER_DEPLOYMENT) {
        record.logs.shift();
    }

    record.updatedAt = new Date().toISOString();
    return logItem;
};

export const appendCloudflareProgressLogs = (projectName, deployId, events) => {
    if (!Array.isArray(events)) {
        return [];
    }

    const added = [];
    for (const evt of events) {
        const item = appendCloudflareLogEntry(projectName, deployId, {
            source: "deploymind",
            tag: evt.tag || "INFO",
            level: evt.level || "info",
            timestamp: evt.timestamp,
            message: evt.message
        });
        if (item) {
            added.push(item);
        }
    }
    return added;
};

export const getIncrementalCloudflareLogs = (
    projectName,
    deployId,
    { afterSequence = 0, since = null } = {}
) => {
    const record = getCloudflareRecord(projectName, deployId);
    if (!record) {
        return null;
    }

    const minSeq = Number.isFinite(Number(afterSequence)) ? Number(afterSequence) : 0;
    const filtered = record.logs.filter((item) => {
        if (item.sequence <= minSeq) {
            return false;
        }
        if (since && item.timestamp <= since) {
            return false;
        }
        return true;
    });

    const lastLog = record.logs.length > 0 ? record.logs[record.logs.length - 1] : null;

    return {
        cloudflareProjectName: record.cloudflareProjectName,
        deployId: record.deployId,
        status: record.status,
        rawStatus: record.rawStatus,
        logsAvailable: record.logsAvailable,
        logsNote: record.logsNote,
        count: filtered.length,
        lastSequence: lastLog ? lastLog.sequence : minSeq,
        lastTimestamp: lastLog ? lastLog.timestamp : since,
        logs: filtered
    };
};

export const syncCloudflareDeploymentState = async (projectName, deployId) => {
    const deploymentInfo = await getPagesDeployment(projectName, deployId);
    const record = getCloudflareRecord(projectName, deployId);
    const previousStatus = record ? record.status : null;

    let liveUrl = (record && record.liveUrl) || deploymentInfo.liveUrl;
    if (deploymentInfo.status === "live" && (!liveUrl || liveUrl.includes("undefined"))) {
        const projectDetails = await getPagesProject(projectName);
        liveUrl = projectDetails.liveUrl;
    }

    let errorMessage = null;
    if (deploymentInfo.status === "build_failed") {
        errorMessage = "Cloudflare Pages build failed during project build.";
    } else if (deploymentInfo.status === "deployment_failed") {
        errorMessage = `Cloudflare Pages deployment failed at stage "${deploymentInfo.stage || "unknown"}".`;
    } else if (deploymentInfo.status === "cancelled") {
        errorMessage = "Cloudflare Pages deployment was cancelled.";
    } else if (deploymentInfo.status === "skipped") {
        errorMessage = "Cloudflare Pages deployment was skipped.";
    }

    if (record) {
        Object.assign(record, {
            status: deploymentInfo.status,
            rawStatus: deploymentInfo.rawStatus,
            liveUrl,
            deploymentUrl: deploymentInfo.deploymentUrl || record.deploymentUrl,
            error: errorMessage,
            updatedAt: new Date().toISOString()
        });

        if (deploymentInfo.status !== previousStatus) {
            if (deploymentInfo.status === "building") {
                appendCloudflareLogEntry(projectName, deployId, {
                    source: "deploymind",
                    tag: "INFO",
                    message: "Cloudflare Pages build in progress"
                });
            } else if (deploymentInfo.status === "deploying") {
                appendCloudflareLogEntry(projectName, deployId, {
                    source: "deploymind",
                    tag: "INFO",
                    message: "Deploying built assets to Cloudflare global edge"
                });
            } else if (deploymentInfo.status === "live") {
                appendCloudflareLogEntry(projectName, deployId, {
                    source: "deploymind",
                    tag: "SUCCESS",
                    level: "success",
                    message: liveUrl
                        ? `Deployment completed (${liveUrl})`
                        : "Deployment completed"
                });
            } else if (
                deploymentInfo.status === "build_failed" ||
                deploymentInfo.status === "deployment_failed" ||
                deploymentInfo.status === "cancelled"
            ) {
                appendCloudflareLogEntry(projectName, deployId, {
                    source: "deploymind",
                    tag: "ERROR",
                    level: "error",
                    message: errorMessage
                });
            }
        }
    }

    try {
        const logResult = await fetchPagesDeploymentLogs(projectName, deployId);
        if (record) {
            for (let idx = 0; idx < logResult.logs.length; idx += 1) {
                const entry = logResult.logs[idx];
                appendCloudflareLogEntry(projectName, deployId, {
                    externalId: `cf:${deployId}:${idx}:${entry.timestamp}:${entry.message}`,
                    source: "cloudflare",
                    tag: entry.tag,
                    level: entry.level,
                    timestamp: entry.timestamp,
                    message: entry.message
                });
            }

            record.logsAvailable = logResult.logsAvailable;
            record.logsNote = logResult.logsAvailable
                ? null
                : "No build logs returned by Cloudflare Pages yet; tracking backend progress and deployment status.";
        }
    } catch {
        // Non-fatal: keep returning verified deployment status even if logs endpoint fails transiently
    }

    return {
        ...deploymentInfo,
        liveUrl,
        error: errorMessage
    };
};

export const waitForCloudflareDeployment = async (
    projectName,
    deployId,
    { maxWaitMs = DEFAULT_SYNC_WAIT_MS, pollIntervalMs = POLL_INTERVAL_MS } = {}
) => {
    const deadline = Date.now() + maxWaitMs;
    let latestState = await syncCloudflareDeploymentState(projectName, deployId);

    while (!CLOUDFLARE_TERMINAL_STATUSES.has(latestState.status) && Date.now() < deadline) {
        await sleep(pollIntervalMs);
        try {
            latestState = await syncCloudflareDeploymentState(projectName, deployId);
        } catch (error) {
            if (
                error.status === 429 ||
                error.code === "CLOUDFLARE_NETWORK_ERROR" ||
                error.code === "CLOUDFLARE_TIMEOUT_ERROR"
            ) {
                const backoff = error.details && error.details.retryAfterSeconds
                    ? Math.min(error.details.retryAfterSeconds * 1000, RATE_LIMIT_BACKOFF_MS)
                    : RATE_LIMIT_BACKOFF_MS;
                if (Date.now() + backoff >= deadline) {
                    break;
                }
                await sleep(backoff);
                continue;
            }
            throw error;
        }
    }

    return latestState;
};

export const startCloudflareDeploymentMonitor = (projectName, deployId) => {
    const record = getCloudflareRecord(projectName, deployId);
    if (!record || record.monitoring || CLOUDFLARE_TERMINAL_STATUSES.has(record.status)) {
        return;
    }

    record.monitoring = true;
    const startedAt = Date.now();

    const scheduleNext = (delayMs) => {
        const timer = setTimeout(poll, delayMs);
        if (typeof timer.unref === "function") {
            timer.unref();
        }
    };

    const poll = async () => {
        const current = getCloudflareRecord(projectName, deployId);
        if (!current) {
            return;
        }

        if (Date.now() - startedAt > MAX_MONITOR_DURATION_MS) {
            appendCloudflareLogEntry(projectName, deployId, {
                source: "deploymind",
                tag: "ERROR",
                level: "error",
                message: "Deployment monitoring timed out after 15 minutes; check status endpoint directly."
            });
            current.monitoring = false;
            return;
        }

        try {
            const state = await syncCloudflareDeploymentState(projectName, deployId);
            if (CLOUDFLARE_TERMINAL_STATUSES.has(state.status)) {
                current.monitoring = false;
                return;
            }
            scheduleNext(POLL_INTERVAL_MS);
        } catch (error) {
            if (error.status === 429) {
                const retryMs = error.details && error.details.retryAfterSeconds
                    ? Math.max(error.details.retryAfterSeconds * 1000, RATE_LIMIT_BACKOFF_MS)
                    : RATE_LIMIT_BACKOFF_MS;
                scheduleNext(retryMs);
                return;
            }

            if (error.code === "CLOUDFLARE_NETWORK_ERROR" || error.code === "CLOUDFLARE_TIMEOUT_ERROR") {
                scheduleNext(RATE_LIMIT_BACKOFF_MS);
                return;
            }

            appendCloudflareLogEntry(projectName, deployId, {
                source: "deploymind",
                tag: "ERROR",
                level: "error",
                message: `Deployment monitoring stopped: ${error.message}`
            });
            current.monitoring = false;
            current.error = error.message;
        }
    };

    scheduleNext(POLL_INTERVAL_MS);
};

export const stopAndClearCloudflareMonitoring = (projectName) => {
    if (typeof projectName !== "string" || !projectName) {
        return 0;
    }

    const prefix = `${projectName.toLowerCase()}:`;
    let cleared = 0;
    for (const [key, record] of deployments.entries()) {
        if (key.toLowerCase().startsWith(prefix)) {
            if (record) {
                record.monitoring = false;
            }
            deployments.delete(key);
            cleared += 1;
        }
    }
    return cleared;
};

/**
 * Deletes a managed Cloudflare Pages project using official
 * DELETE /accounts/{account_id}/pages/projects/{project_name}.
 * Verifies project identity and optional GitHub repository linkage before deletion.
 * Never deletes DNS zones, domains, Workers, or accounts.
 */
export const deleteCloudflareProject = async ({
    projectName,
    expectedProjectId = null,
    expectedRepoOwner = null,
    expectedRepoName = null
} = {}) => {
    if (!isValidCloudflareProjectName(projectName)) {
        throw new CloudflareServiceError(
            "Invalid Cloudflare Pages project name.",
            400,
            "INVALID_CLOUDFLARE_PROJECT_NAME"
        );
    }

    // Fail fast if Cloudflare credentials are missing
    getCloudflareConfig();

    let details;
    try {
        details = await getPagesProject(projectName);
    } catch (error) {
        if (error && error.status === 404) {
            stopAndClearCloudflareMonitoring(projectName);
            return {
                status: "already_deleted",
                projectName,
                verified: true
            };
        }
        throw error;
    }

    if (expectedProjectId && details.projectId && details.projectId !== expectedProjectId) {
        throw new CloudflareServiceError(
            "Cloudflare Pages project ID does not match stored project metadata. Deletion refused for safety.",
            403,
            "CLOUDFLARE_IDENTITY_MISMATCH"
        );
    }

    if (expectedRepoOwner && details.repoOwner && details.repoOwner.toLowerCase() !== expectedRepoOwner.toLowerCase()) {
        throw new CloudflareServiceError(
            "Cloudflare Pages project repository owner does not match this project. Deletion refused for safety.",
            403,
            "CLOUDFLARE_OWNERSHIP_MISMATCH"
        );
    }

    if (expectedRepoName && details.repoName && details.repoName.toLowerCase() !== expectedRepoName.toLowerCase()) {
        throw new CloudflareServiceError(
            "Cloudflare Pages project repository name does not match this project. Deletion refused for safety.",
            403,
            "CLOUDFLARE_OWNERSHIP_MISMATCH"
        );
    }

    try {
        await cloudflareRequest(`/pages/projects/${encodeURIComponent(projectName)}`, "DELETE");
    } catch (error) {
        if (error && error.status === 404) {
            try {
                await getPagesProject(projectName);
            } catch (verifyErr) {
                if (verifyErr && verifyErr.status === 404) {
                    stopAndClearCloudflareMonitoring(projectName);
                    return {
                        status: "already_deleted",
                        projectName,
                        verified: true
                    };
                }
            }
        }
        throw error;
    }

    stopAndClearCloudflareMonitoring(projectName);
    return {
        status: "deleted",
        projectName,
        verified: true
    };
};
