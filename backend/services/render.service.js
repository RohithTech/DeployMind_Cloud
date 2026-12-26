import {
    getRenderRecord,
    appendRenderLogEntry,
    updateRenderDeploymentStatus,
    stopAndClearRenderMonitoring
} from "./renderDeploymentLog.service.js";

const DEFAULT_RENDER_API_URL = "https://api.render.com/v1";
const REQUEST_TIMEOUT_MS = 15000;
const POLL_INTERVAL_MS = 5000;
const RATE_LIMIT_BACKOFF_MS = 12000;
const MAX_MONITOR_DURATION_MS = 15 * 60 * 1000; // 15 minutes

export const TERMINAL_STATUSES = new Set([
    "live",
    "build_failed",
    "deployment_failed",
    "cancelled",
    "deactivated"
]);

export class RenderServiceError extends Error {
    constructor(message, status = 500, code = "RENDER_ERROR", details = undefined) {
        super(message);
        this.name = "RenderServiceError";
        this.status = status;
        this.code = code;
        if (details !== undefined) {
            this.details = details;
        }
    }
}

export const getRenderConfig = () => {
    const apiKey = process.env.RENDER_API_KEY ? process.env.RENDER_API_KEY.trim() : "";
    const ownerId = process.env.RENDER_OWNER_ID ? process.env.RENDER_OWNER_ID.trim() : "";
    const rawBaseUrl = process.env.RENDER_API_URL ? process.env.RENDER_API_URL.trim() : "";
    const baseUrl = (rawBaseUrl || DEFAULT_RENDER_API_URL).replace(/\/+$/, "");
    const environmentId = process.env.RENDER_ENVIRONMENT_ID ? process.env.RENDER_ENVIRONMENT_ID.trim() : "";
    if (!apiKey) {
        throw new RenderServiceError(
            "Missing Render API key (RENDER_API_KEY) in environment configuration.",
            500,
            "MISSING_RENDER_CREDENTIALS"
        );
    }

    if (!ownerId) {
        throw new RenderServiceError(
            "Missing Render workspace owner ID (RENDER_OWNER_ID) in environment configuration.",
            500,
            "MISSING_RENDER_OWNER_ID"
        );
    }

    if (!environmentId) {
        throw new RenderServiceError(
            "Missing Render environment ID (RENDER_ENVIRONMENT_ID) in environment configuration.",
            500,
            "MISSING_RENDER_ENVIRONMENT_ID"
        );
    }

    return { apiKey, ownerId, baseUrl, environmentId };
};

const classifyRenderError = (status, data, headers) => {
    const rawMessage = (data && (data.message || data.error)) || "Render API request failed";
    const retryAfterHeader = headers ? headers.get("retry-after") : null;
    const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : null;

    if (status === 401) {
        return new RenderServiceError(
            "Render authentication failed: invalid or expired API key.",
            401,
            "INVALID_RENDER_CREDENTIALS"
        );
    }

    if (status === 429) {
        return new RenderServiceError(
            "Render API rate limit exceeded. Please retry shortly.",
            429,
            "RENDER_RATE_LIMIT_EXCEEDED",
            Number.isFinite(retryAfterSec) ? { retryAfterSeconds: retryAfterSec } : undefined
        );
    }

    if (status === 402 || /plan|upgrade|billing|quota|limit reached/i.test(rawMessage)) {
        return new RenderServiceError(
            `Render plan or usage limitation encountered: ${rawMessage}`,
            status === 402 ? 402 : 403,
            "RENDER_PLAN_LIMITATION"
        );
    }

    if (status === 403) {
        return new RenderServiceError(
            `Insufficient Render permissions: ${rawMessage}`,
            403,
            "RENDER_PERMISSION_DENIED"
        );
    }

    if (status === 404) {
        return new RenderServiceError(
            `Render resource not found: ${rawMessage}`,
            404,
            "RENDER_RESOURCE_NOT_FOUND"
        );
    }

    if (status === 409 || /already exists|already in use|duplicate|name.*taken/i.test(rawMessage)) {
        return new RenderServiceError(
            `Render service conflict: ${rawMessage}`,
            409,
            "DUPLICATE_SERVICE_NAME"
        );
    }

    if (status === 400 || status === 422) {
        return new RenderServiceError(
            `Render request validation failed: ${rawMessage}`,
            status,
            "RENDER_VALIDATION_ERROR"
        );
    }

    return new RenderServiceError(rawMessage, status, "RENDER_API_ERROR");
};

const renderRequest = async (endpoint, method = "GET", body = undefined) => {
    const { apiKey, baseUrl } = getRenderConfig();

    let response;
    try {
        response = await fetch(`${baseUrl}${endpoint}`, {
            method,
            headers: {
                Authorization: `Bearer ${apiKey}`,
                Accept: "application/json",
                "Content-Type": "application/json",
                "User-Agent": "DeployMind-Backend"
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    } catch (err) {
        if (err && (err.name === "TimeoutError" || err.name === "AbortError")) {
            throw new RenderServiceError(
                "Render API request timed out.",
                504,
                "RENDER_TIMEOUT_ERROR"
            );
        }

        const causeCode = err && err.cause && err.cause.code ? ` (${err.cause.code})` : "";
        throw new RenderServiceError(
            `Network error communicating with Render API${causeCode}.`,
            503,
            "RENDER_NETWORK_ERROR"
        );
    }

    const rawText = await response.text();
    let data = null;
    if (rawText) {
        try {
            data = JSON.parse(rawText);
        } catch {
            data = { message: rawText };
        }
    }

    if (!response.ok) {
        throw classifyRenderError(response.status, data, response.headers);
    }

    return data;
};

const mapRenderStatus = (rawStatus) => {
    switch (rawStatus) {
        case "created":
            return "created";
        case "queued":
            return "queued";
        case "build_in_progress":
            return "building";
        case "pre_deploy_in_progress":
        case "update_in_progress":
            return "deploying";
        case "live":
            return "live";
        case "build_failed":
            return "build_failed";
        case "pre_deploy_failed":
        case "update_failed":
            return "deployment_failed";
        case "canceled":
            return "cancelled";
        case "deactivated":
            return "deactivated";
        default:
            return rawStatus || "unknown";
    }
};

const extractLiveUrl = (serviceObj) => {
    if (!serviceObj || !serviceObj.serviceDetails) {
        return null;
    }

    const details = serviceObj.serviceDetails;
    if (typeof details.url === "string" && details.url.trim()) {
        return details.url.trim();
    }

    if (details.staticSiteDetails && typeof details.staticSiteDetails.url === "string" && details.staticSiteDetails.url.trim()) {
        return details.staticSiteDetails.url.trim();
    }

    return null;
};

const normalizeServiceResponse = (rawData, expectedOwnerId = null, expectedEnvironmentId = null) => {
    const service = rawData && rawData.service ? rawData.service : rawData;

    if (!service || !service.id) {
        throw new RenderServiceError(
            "Unexpected Render API response: missing service identifier.",
            502,
            "RENDER_INVALID_RESPONSE"
        );
    }

    if (expectedOwnerId && service.ownerId && service.ownerId !== expectedOwnerId) {
        throw new RenderServiceError(
            "Render service does not belong to the configured workspace owner.",
            403,
            "RENDER_OWNERSHIP_MISMATCH"
        );
    }

    if (expectedEnvironmentId && service.environmentId && service.environmentId !== expectedEnvironmentId) {
        throw new RenderServiceError(
            "Render service does not belong to the configured Render environment.",
            403,
            "RENDER_OWNERSHIP_MISMATCH"
        );
    }

    const details = service.serviceDetails && service.serviceDetails.staticSiteDetails
        ? service.serviceDetails.staticSiteDetails
        : service.serviceDetails || {};

    return {
        serviceId: service.id,
        name: service.name,
        ownerId: service.ownerId || null,
        environmentId: service.environmentId || null,
        type: service.type,
        repo: service.repo || null,
        branch: service.branch || null,
        rootDir: service.rootDir || "",
        autoDeployTrigger: service.autoDeployTrigger || null,
        dashboardUrl: service.dashboardUrl || null,
        buildCommand: details.buildCommand !== undefined ? details.buildCommand : null,
        publishPath: details.publishPath !== undefined ? details.publishPath : null,
        liveUrl: extractLiveUrl(service),
        createdAt: service.createdAt || null,
        updatedAt: service.updatedAt || null,
        deployId: rawData && rawData.deployId ? rawData.deployId : null
    };
};

export const listServiceDeploys = async (serviceId, limit = 1) => {
    const data = await renderRequest(
        `/services/${encodeURIComponent(serviceId)}/deploys?limit=${limit}`
    );

    if (!Array.isArray(data)) {
        return [];
    }

    return data.map((item) => (item && item.deploy ? item.deploy : item)).filter(Boolean);
};

export const findStaticSiteServiceByName = async (name) => {
    if (typeof name !== "string" || !name.trim()) {
        return null;
    }
    const { ownerId, environmentId } = getRenderConfig();
    const params = new URLSearchParams({
        name: name.trim(),
        type: "static_site",
        limit: "5"
    });
    if (ownerId) {
        params.append("ownerId", ownerId);
    }
    const data = await renderRequest(`/services?${params.toString()}`);
    if (!Array.isArray(data)) {
        return null;
    }
    const match = data
        .map((item) => (item && item.service ? item.service : item))
        .find(
            (svc) =>
                svc &&
                svc.name === name.trim() &&
                (!ownerId || !svc.ownerId || svc.ownerId === ownerId) &&
                (!environmentId || !svc.environmentId || svc.environmentId === environmentId)
        );
    return match ? normalizeServiceResponse(match, ownerId, environmentId) : null;
};

export const fetchRenderBuildLogs = async ({
    serviceId,
    buildId = null,
    startTime = null,
    endTime = null
}) => {
    return fetchBuildLogsPage({ serviceId, buildId, startTime, endTime });
};

export const triggerDeploy = async (serviceId, { clearCache = "do_not_clear", commitId = null } = {}) => {
    const body = { clearCache };
    if (commitId) {
        body.commitId = commitId;
    }

    const data = await renderRequest(
        `/services/${encodeURIComponent(serviceId)}/deploys`,
        "POST",
        body
    );

    const deploy = data && data.deploy ? data.deploy : data;
    if (!deploy || !deploy.id) {
        throw new RenderServiceError(
            "Unexpected Render API response: missing deploy identifier.",
            502,
            "RENDER_INVALID_RESPONSE"
        );
    }

    return {
        deployId: deploy.id,
        buildId: deploy.buildId || null,
        rawStatus: deploy.status || "created",
        status: mapRenderStatus(deploy.status || "created"),
        createdAt: deploy.createdAt || null,
        updatedAt: deploy.updatedAt || null
    };
};

export const createStaticSiteService = async ({
    name,
    repoUrl,
    branch = "main",
    rootDir = "",
    buildCommand = "",
    publishPath = "."
}) => {
    const { ownerId, environmentId } = getRenderConfig();

    const payload = {
        type: "static_site",
        name,
        ownerId,
        environmentId,
        repo: repoUrl,
        branch,
        autoDeployTrigger: "off",
        serviceDetails: {
            buildCommand: buildCommand || "",
            publishPath: publishPath || "."
        }
    };

    if (rootDir) {
        payload.rootDir = rootDir;
    }

    const createdData = await renderRequest("/services", "POST", payload);
    const service = normalizeServiceResponse(createdData, ownerId, environmentId);

    // Check whether Render already initiated a deployment on service creation before triggering one
    let deployId = service.deployId;
    let initialStatus = "created";
    let initialRawStatus = "created";
    let buildId = null;

    if (!deployId) {
        const recentDeploys = await listServiceDeploys(service.serviceId, 1);
        if (recentDeploys.length > 0) {
            deployId = recentDeploys[0].id;
            initialRawStatus = recentDeploys[0].status || "created";
            initialStatus = mapRenderStatus(initialRawStatus);
            buildId = recentDeploys[0].buildId || null;
        } else {
            const triggered = await triggerDeploy(service.serviceId);
            deployId = triggered.deployId;
            initialRawStatus = triggered.rawStatus;
            initialStatus = triggered.status;
            buildId = triggered.buildId;
        }
    }

    return {
        ...service,
        deployId,
        buildId,
        rawStatus: initialRawStatus,
        status: initialStatus
    };
};

export const getServiceDetails = async (serviceId) => {
    const { ownerId, environmentId } = getRenderConfig();
    const data = await renderRequest(`/services/${encodeURIComponent(serviceId)}`);
    return normalizeServiceResponse(data, ownerId, environmentId);
};

export const getDeployStatus = async (serviceId, deployId) => {
    const data = await renderRequest(
        `/services/${encodeURIComponent(serviceId)}/deploys/${encodeURIComponent(deployId)}`
    );

    const deploy = data && data.deploy ? data.deploy : data;
    if (!deploy || !deploy.id) {
        throw new RenderServiceError(
            "Unexpected Render API response: missing deploy details.",
            502,
            "RENDER_INVALID_RESPONSE"
        );
    }

    const rawStatus = deploy.status || "unknown";
    return {
        deployId: deploy.id,
        buildId: deploy.buildId || null,
        rawStatus,
        status: mapRenderStatus(rawStatus),
        trigger: deploy.trigger || null,
        commitId: deploy.commit && deploy.commit.id ? deploy.commit.id : null,
        createdAt: deploy.createdAt || null,
        updatedAt: deploy.updatedAt || null,
        finishedAt: deploy.finishedAt || null
    };
};

const fetchBuildLogsPage = async ({ serviceId, buildId = null, startTime = null, endTime = null }) => {
    const { ownerId } = getRenderConfig();
    const params = new URLSearchParams({
        ownerId,
        resource: serviceId,
        type: "build",
        direction: "forward"
    });

    if (buildId) {
        params.append("buildId", buildId);
    }
    if (startTime) {
        params.append("startTime", startTime);
    }
    if (endTime) {
        params.append("endTime", endTime);
    }

    return renderRequest(`/logs?${params.toString()}`);
};

export const syncBuildLogs = async (serviceId, deployId) => {
    const record = getRenderRecord(serviceId, deployId);
    if (!record) {
        return { logsAvailable: null, newLogs: [] };
    }

    const newLogs = [];
    let startTime = record.lastRenderTimestamp || record.createdAt;
    let endTime = null;

    try {
        for (let page = 0; page < 5; page += 1) {
            const response = await fetchBuildLogsPage({
                serviceId,
                buildId: record.buildId,
                startTime,
                endTime
            });

            const entries = Array.isArray(response && response.logs) ? response.logs : [];
            for (const entry of entries) {
                const labelLevel = entry.labels && entry.labels.level ? entry.labels.level : "info";
                const added = appendRenderLogEntry(serviceId, deployId, {
                    externalId: entry.id || undefined,
                    source: "render",
                    tag: "BUILD",
                    level: labelLevel,
                    timestamp: entry.timestamp,
                    message: entry.message
                });
                if (added) {
                    newLogs.push(added);
                }
            }

            if (response && response.hasMore && response.nextStartTime) {
                startTime = response.nextStartTime;
                endTime = response.nextEndTime || null;
            } else {
                break;
            }
        }

        if (newLogs.length > 0 || record.logsAvailable === true) {
            updateRenderDeploymentStatus(serviceId, deployId, {
                logsAvailable: true,
                logsNote: null
            });
        } else {
            updateRenderDeploymentStatus(serviceId, deployId, {
                logsAvailable: false,
                logsNote: "No build logs returned by Render yet (or Render does not expose build logs for this static site); tracking backend progress and deployment status."
            });
        }

        return {
            logsAvailable: getRenderRecord(serviceId, deployId).logsAvailable,
            newLogs
        };
    } catch (error) {
        // Static sites or unsupported log filters must not crash status/log polling
        if (error.status === 400 || error.status === 404) {
            updateRenderDeploymentStatus(serviceId, deployId, {
                logsAvailable: false,
                logsNote: "Render does not expose build logs via GET /v1/logs for this static site deployment; returning backend progress events and deployment status."
            });
            return { logsAvailable: false, newLogs: [] };
        }

        throw error;
    }
};

export const syncDeploymentState = async (serviceId, deployId) => {
    const deployInfo = await getDeployStatus(serviceId, deployId);
    const record = getRenderRecord(serviceId, deployId);
    const previousStatus = record ? record.status : null;

    let liveUrl = record ? record.liveUrl : null;
    let errorMessage = record ? record.error : null;

    if (deployInfo.status === "live" && !liveUrl) {
        const serviceDetails = await getServiceDetails(serviceId);
        liveUrl = serviceDetails.liveUrl;
    }

    if (deployInfo.status === "build_failed") {
        errorMessage = "Render build failed during static site build.";
    } else if (deployInfo.status === "deployment_failed") {
        errorMessage = "Render deployment failed while publishing site.";
    } else if (deployInfo.status === "cancelled") {
        errorMessage = "Render deployment was cancelled.";
    }

    if (record) {
        updateRenderDeploymentStatus(serviceId, deployId, {
            status: deployInfo.status,
            rawStatus: deployInfo.rawStatus,
            buildId: deployInfo.buildId || record.buildId,
            liveUrl,
            error: errorMessage
        });

        if (deployInfo.status !== previousStatus) {
            if (deployInfo.status === "building") {
                appendRenderLogEntry(serviceId, deployId, {
                    source: "deploymind",
                    tag: "INFO",
                    message: "Render build in progress"
                });
            } else if (deployInfo.status === "deploying") {
                appendRenderLogEntry(serviceId, deployId, {
                    source: "deploymind",
                    tag: "INFO",
                    message: "Publishing static assets on Render"
                });
            } else if (deployInfo.status === "live") {
                appendRenderLogEntry(serviceId, deployId, {
                    source: "deploymind",
                    tag: "SUCCESS",
                    level: "success",
                    message: liveUrl
                        ? `Deployment completed (${liveUrl})`
                        : "Deployment completed"
                });
            } else if (
                deployInfo.status === "build_failed" ||
                deployInfo.status === "deployment_failed" ||
                deployInfo.status === "cancelled"
            ) {
                appendRenderLogEntry(serviceId, deployId, {
                    source: "deploymind",
                    tag: "ERROR",
                    level: "error",
                    message: errorMessage
                });
            }
        }
    }

    try {
        await syncBuildLogs(serviceId, deployId);
    } catch {
        // Non-fatal during status sync; deployment status still returned
    }

    return {
        ...deployInfo,
        liveUrl,
        error: errorMessage
    };
};

export const startDeploymentMonitor = (serviceId, deployId) => {
    const record = getRenderRecord(serviceId, deployId);
    if (!record || record.monitoring) {
        return;
    }

    updateRenderDeploymentStatus(serviceId, deployId, { monitoring: true });
    const startedAt = Date.now();

    const scheduleNext = (delayMs) => {
        const timer = setTimeout(poll, delayMs);
        if (typeof timer.unref === "function") {
            timer.unref();
        }
    };

    const poll = async () => {
        const current = getRenderRecord(serviceId, deployId);
        if (!current) {
            return;
        }

        if (Date.now() - startedAt > MAX_MONITOR_DURATION_MS) {
            appendRenderLogEntry(serviceId, deployId, {
                source: "deploymind",
                tag: "ERROR",
                level: "error",
                message: "Deployment monitoring timed out after 15 minutes; check status endpoint directly."
            });
            updateRenderDeploymentStatus(serviceId, deployId, { monitoring: false });
            return;
        }

        try {
            const state = await syncDeploymentState(serviceId, deployId);
            if (TERMINAL_STATUSES.has(state.status)) {
                updateRenderDeploymentStatus(serviceId, deployId, { monitoring: false });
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

            if (error.code === "RENDER_NETWORK_ERROR" || error.code === "RENDER_TIMEOUT_ERROR") {
                scheduleNext(RATE_LIMIT_BACKOFF_MS);
                return;
            }

            appendRenderLogEntry(serviceId, deployId, {
                source: "deploymind",
                tag: "ERROR",
                level: "error",
                message: `Deployment monitoring stopped: ${error.message}`
            });
            updateRenderDeploymentStatus(serviceId, deployId, {
                monitoring: false,
                error: error.message
            });
        }
    };

    scheduleNext(POLL_INTERVAL_MS);
};

const normalizeRepoUrlForCompare = (url) => {
    if (typeof url !== "string") {
        return "";
    }
    return url.trim().replace(/\.git$/i, "").replace(/\/+$/, "").toLowerCase();
};

/**
 * Deletes a managed Render service using official DELETE /v1/services/{serviceId}.
 * Verifies workspace owner, environment, and linked GitHub repository URL before
 * issuing the DELETE request. Expects 204 No Content on success.
 */
export const deleteRenderService = async ({
    serviceId,
    expectedRepoUrl = null
} = {}) => {
    if (typeof serviceId !== "string" || !/^srv-[a-zA-Z0-9_-]{4,64}$/.test(serviceId)) {
        throw new RenderServiceError(
            "Invalid Render service identifier.",
            400,
            "INVALID_SERVICE_IDENTIFIER"
        );
    }

    // Fail fast if credentials or workspace configuration are missing
    getRenderConfig();

    let serviceDetails;
    try {
        serviceDetails = await getServiceDetails(serviceId);
    } catch (error) {
        if (error && (error.status === 404 || error.status === 410)) {
            stopAndClearRenderMonitoring(serviceId);
            return {
                status: "already_deleted",
                serviceId,
                verified: true
            };
        }
        throw error;
    }

    if (expectedRepoUrl) {
        const expected = normalizeRepoUrlForCompare(expectedRepoUrl);
        const actual = normalizeRepoUrlForCompare(serviceDetails.repo);
        if (actual && expected && actual !== expected) {
            throw new RenderServiceError(
                "Render service repository does not match this project. Deletion refused for safety.",
                403,
                "RENDER_OWNERSHIP_MISMATCH"
            );
        }
    }

    try {
        await renderRequest(`/services/${encodeURIComponent(serviceId)}`, "DELETE");
    } catch (error) {
        if (error && error.status === 410) {
            stopAndClearRenderMonitoring(serviceId);
            return {
                status: "already_deleted",
                serviceId,
                verified: true
            };
        }
        // Ambiguous 404 during DELETE is not silently treated as success unless verified via follow-up GET
        if (error && error.status === 404) {
            try {
                await getServiceDetails(serviceId);
            } catch (verifyErr) {
                if (verifyErr && (verifyErr.status === 404 || verifyErr.status === 410)) {
                    stopAndClearRenderMonitoring(serviceId);
                    return {
                        status: "already_deleted",
                        serviceId,
                        verified: true
                    };
                }
            }
        }
        throw error;
    }

    stopAndClearRenderMonitoring(serviceId);
    return {
        status: "deleted",
        serviceId,
        verified: true
    };
};
