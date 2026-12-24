import { EventEmitter } from "node:events";
import crypto from "node:crypto";

/**
 * Temporary in-memory store for Render deployment state and terminal logs.
 * NOTE: Without a database, all tracked Render deployment metadata and logs are lost when the backend restarts.
 * Emits "log" and "status" events on `renderDeploymentEvents` for future Socket.IO integration.
 */
export const renderDeploymentEvents = new EventEmitter();
const renderDeployments = new Map();

const MAX_TRACKED_DEPLOYMENTS = 200;
const MAX_LOGS_PER_DEPLOYMENT = 5000;

const makeKey = (serviceId, deployId) => `${serviceId}:${deployId}`;

const evictOldestIfNeeded = () => {
    if (renderDeployments.size < MAX_TRACKED_DEPLOYMENTS) {
        return;
    }
    const oldestKey = renderDeployments.keys().next().value;
    if (oldestKey) {
        renderDeployments.delete(oldestKey);
    }
};

export const createOrUpdateRenderRecord = (record) => {
    const key = makeKey(record.serviceId, record.deployId);
    const existing = renderDeployments.get(key);
    const now = new Date().toISOString();

    if (existing) {
        Object.assign(existing, record, { updatedAt: now });
        return existing;
    }

    evictOldestIfNeeded();

    const created = {
        serviceId: record.serviceId,
        deployId: record.deployId,
        buildId: record.buildId || null,
        projectId: record.projectId || null,
        userId: record.userId || null,
        targetId: record.targetId || record.serviceId,
        versionId: record.versionId || null,
        versionNumber: Number.isInteger(record.versionNumber) ? record.versionNumber : null,
        requestedCommitSha: record.requestedCommitSha || null,
        actualCommitSha: record.actualCommitSha || null,
        projectName: record.projectName || null,
        framework: record.framework || null,
        provider: "render",
        githubRepoUrl: record.githubRepoUrl || null,
        repositoryId: record.repositoryId || null,
        branch: record.branch || "main",
        visibility: record.visibility || "private",
        status: record.status || "created",
        rawStatus: record.rawStatus || "created",
        liveUrl: record.liveUrl || null,
        productionUrl: record.productionUrl || record.liveUrl || null,
        startedAt: record.startedAt || now,
        completedAt: record.completedAt || null,
        error: record.error || null,
        logsAvailable: record.logsAvailable !== undefined ? record.logsAvailable : null,
        logsNote: record.logsNote || null,
        logs: [],
        seenLogKeys: new Set(),
        lastRenderTimestamp: null,
        sequenceCounter: 0,
        monitoring: false,
        createdAt: now,
        updatedAt: now
    };

    renderDeployments.set(key, created);
    return created;
};

export const getRenderRecord = (serviceId, deployId) => (
    renderDeployments.get(makeKey(serviceId, deployId)) || null
);

const RENDER_TERMINAL_STATUSES = new Set([
    "live",
    "build_failed",
    "update_failed",
    "pre_deploy_failed",
    "canceled",
    "deactivated",
    "failed",
    "cancelled"
]);

export const hasActiveRenderDeploymentForTarget = (serviceId) => {
    if (typeof serviceId !== "string" || !serviceId) {
        return false;
    }
    for (const record of renderDeployments.values()) {
        if (record.serviceId !== serviceId) continue;
        if (!RENDER_TERMINAL_STATUSES.has(String(record.status || "").toLowerCase())) {
            return true;
        }
    }
    return false;
};

export const appendRenderLogEntry = (serviceId, deployId, entry) => {
    const record = getRenderRecord(serviceId, deployId);
    if (!record) {
        return null;
    }

    const source = entry.source === "render" ? "render" : "deploymind";
    const tag = entry.tag || (source === "render" ? "BUILD" : "INFO");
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

    const formattedLine = `[${tag}] ${message}`;
    const logItem = {
        id: entry.externalId || crypto.randomUUID(),
        sequence: record.sequenceCounter,
        timestamp,
        level,
        source,
        tag,
        message,
        formatted: formattedLine
    };

    record.logs.push(logItem);
    if (record.logs.length > MAX_LOGS_PER_DEPLOYMENT) {
        record.logs.shift();
    }

    if (source === "render" && (!record.lastRenderTimestamp || timestamp > record.lastRenderTimestamp)) {
        record.lastRenderTimestamp = timestamp;
    }

    record.logs.sort((a, b) => {
        if (a.timestamp === b.timestamp) {
            return a.sequence - b.sequence;
        }
        return a.timestamp < b.timestamp ? -1 : 1;
    });

    record.updatedAt = new Date().toISOString();

    renderDeploymentEvents.emit("log", {
        serviceId,
        deployId,
        log: logItem
    });

    return logItem;
};

export const appendRenderProgressLogs = (serviceId, deployId, events) => {
    if (!Array.isArray(events)) {
        return [];
    }

    const added = [];
    for (const evt of events) {
        const item = appendRenderLogEntry(serviceId, deployId, {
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

export const updateRenderDeploymentStatus = (serviceId, deployId, patch) => {
    const record = getRenderRecord(serviceId, deployId);
    if (!record) {
        return null;
    }

    const previousStatus = record.status;
    Object.assign(record, patch, { updatedAt: new Date().toISOString() });

    if (patch.status && patch.status !== previousStatus) {
        renderDeploymentEvents.emit("status", {
            serviceId,
            deployId,
            previousStatus,
            status: record.status,
            rawStatus: record.rawStatus,
            liveUrl: record.liveUrl,
            error: record.error
        });
    }

    return record;
};

export const getIncrementalRenderLogs = (serviceId, deployId, { afterSequence = 0, since = null } = {}) => {
    const record = getRenderRecord(serviceId, deployId);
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
        serviceId: record.serviceId,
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

export const stopAndClearRenderMonitoring = (serviceId) => {
    if (typeof serviceId !== "string" || !serviceId) {
        return 0;
    }

    let cleared = 0;
    for (const [key, record] of renderDeployments.entries()) {
        if (record && record.serviceId === serviceId) {
            record.monitoring = false;
            renderDeployments.delete(key);
            cleared += 1;
        }
    }
    return cleared;
};
