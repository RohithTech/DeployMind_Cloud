import crypto from "node:crypto";
import mongoose from "mongoose";

import {
    Deployment,
    TERMINAL_DEPLOYMENT_STATUSES,
    canTransitionDeploymentStatus
} from "../models/deployment.model.js";

const parsePositiveInt = (raw, fallback) => {
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

export const DEPLOYMENT_LEASE_MS =
    parsePositiveInt(process.env.DEPLOYMENT_LEASE_SECONDS, 300) * 1000;

const toObjectId = (id) => {
    if (id instanceof mongoose.Types.ObjectId) return id;
    if (typeof id === "string" && mongoose.isValidObjectId(id)) {
        return new mongoose.Types.ObjectId(id);
    }
    return null;
};

const nonTerminalFilter = () => ({
    status: { $nin: [...TERMINAL_DEPLOYMENT_STATUSES] }
});

/**
 * Atomically claims a deployment for worker execution with a unique fencing
 * token (executionId) and bounded lease (lockExpiresAt).
 *
 * Refuses to claim:
 *  - Terminal deployments (live, failed, cancelled)
 *  - Deployments cancelled cooperatively (cancellationRequestedAt set)
 *  - Deployments held by another active (non-expired) worker lease
 */
export const claimDeploymentExecution = async ({
    deploymentId,
    expectedJobId = null,
    workerId = `pid-${process.pid}`,
    leaseMs = DEPLOYMENT_LEASE_MS
}) => {
    const oid = toObjectId(deploymentId);
    if (!oid) return { claimed: false, reason: "invalid_deployment_id", deployment: null };

    const now = new Date();
    const executionId = crypto.randomUUID();
    const lockExpiresAt = new Date(now.getTime() + leaseMs);

    const query = {
        _id: oid,
        ...nonTerminalFilter(),
        cancellationRequestedAt: null,
        $or: [
            { status: { $in: ["pending_enqueue", "queued", "recovery_required"] } },
            {
                status: { $in: ["preparing", "deploying", "building"] },
                $or: [
                    { lockExpiresAt: null },
                    { lockExpiresAt: { $lte: now } }
                ]
            }
        ]
    };

    if (expectedJobId) {
        query.jobId = expectedJobId;
    }

    const updated = await Deployment.findOneAndUpdate(
        query,
        {
            $set: {
                status: "preparing",
                queueState: "queued",
                processingStage: "worker_claimed",
                executionId,
                workerId: String(workerId).slice(0, 120),
                lockExpiresAt,
                lastHeartbeatAt: now,
                startedAt: now
            },
            $inc: { attemptCount: 1 }
        },
        { returnDocument: "after" }
    ).lean();

    if (!updated) {
        const current = await Deployment.findById(oid).lean();
        if (!current) {
            return { claimed: false, reason: "not_found", deployment: null };
        }
        if (TERMINAL_DEPLOYMENT_STATUSES.includes(current.status)) {
            return { claimed: false, reason: "already_terminal", deployment: current };
        }
        if (current.cancellationRequestedAt) {
            return { claimed: false, reason: "cancellation_requested", deployment: current };
        }
        if (expectedJobId && current.jobId !== expectedJobId) {
            return { claimed: false, reason: "job_id_mismatch", deployment: current };
        }
        return { claimed: false, reason: "lease_active", deployment: current };
    }

    return {
        claimed: true,
        executionId,
        deployment: updated
    };
};

export const renewDeploymentLease = async ({
    deploymentId,
    executionId,
    leaseMs = DEPLOYMENT_LEASE_MS
}) => {
    const oid = toObjectId(deploymentId);
    if (!oid || !executionId) return false;

    const now = new Date();
    const updated = await Deployment.findOneAndUpdate(
        {
            _id: oid,
            executionId,
            ...nonTerminalFilter()
        },
        {
            $set: {
                lockExpiresAt: new Date(now.getTime() + leaseMs),
                lastHeartbeatAt: now
            }
        },
        { returnDocument: "after" }
    ).lean();

    return Boolean(updated);
};

export const isDeploymentCancellationRequested = async ({ deploymentId }) => {
    const oid = toObjectId(deploymentId);
    if (!oid) return true;
    const doc = await Deployment.findById(oid)
        .select({ status: 1, cancellationRequestedAt: 1 })
        .lean();
    if (!doc) return true;
    return doc.status === "cancelled" || Boolean(doc.cancellationRequestedAt);
};

export const updateDeploymentProgress = async ({
    deploymentId,
    executionId,
    status = null,
    processingStage = null,
    progress = null,
    leaseMs = DEPLOYMENT_LEASE_MS
}) => {
    const oid = toObjectId(deploymentId);
    if (!oid || !executionId) return null;

    if (status) {
        const current = await Deployment.findOne({ _id: oid, executionId })
            .select({ status: 1 })
            .lean();
        if (!current || TERMINAL_DEPLOYMENT_STATUSES.includes(current.status)) {
            return null;
        }
        if (status !== current.status && !canTransitionDeploymentStatus(current.status, status)) {
            return null;
        }
    }

    const now = new Date();
    const $set = {
        lockExpiresAt: new Date(now.getTime() + leaseMs),
        lastHeartbeatAt: now
    };
    if (status) $set.status = status;
    if (typeof processingStage === "string" && processingStage.trim()) {
        $set.processingStage = processingStage.trim().slice(0, 80);
    }
    if (typeof progress === "number" && Number.isFinite(progress)) {
        $set.progress = Math.max(0, Math.min(100, Math.round(progress)));
    }

    return Deployment.findOneAndUpdate(
        {
            _id: oid,
            executionId,
            ...nonTerminalFilter()
        },
        { $set },
        { returnDocument: "after" }
    ).lean();
};

export const persistProviderIdentifiers = async ({
    deploymentId,
    executionId,
    providerServiceId = undefined,
    providerDeploymentId = undefined
}) => {
    const oid = toObjectId(deploymentId);
    if (!oid || !executionId) return null;

    const $set = { lastHeartbeatAt: new Date() };
    if (providerServiceId !== undefined) {
        $set.providerServiceId = providerServiceId
            ? String(providerServiceId).trim().slice(0, 120)
            : null;
    }
    if (providerDeploymentId !== undefined) {
        $set.providerDeploymentId = providerDeploymentId
            ? String(providerDeploymentId).trim().slice(0, 120)
            : null;
    }

    return Deployment.findOneAndUpdate(
        {
            _id: oid,
            executionId,
            ...nonTerminalFilter()
        },
        { $set },
        { returnDocument: "after" }
    ).lean();
};

export const recordProviderStatus = async ({
    deploymentId,
    executionId,
    providerStatus,
    internalStatus = null,
    processingStage = null,
    progress = null
}) => {
    const oid = toObjectId(deploymentId);
    if (!oid || !executionId) return null;

    // Never allow recordProviderStatus to mark a deployment 'live' without markDeploymentLive.
    if (internalStatus === "live") {
        throw new Error("Use markDeploymentLive with explicit provider confirmation to set status='live'.");
    }

    const $set = {
        providerStatus: providerStatus ? String(providerStatus).trim().slice(0, 80) : null,
        lastHeartbeatAt: new Date()
    };
    if (internalStatus) {
        const current = await Deployment.findOne({ _id: oid, executionId })
            .select({ status: 1 })
            .lean();
        if (!current || TERMINAL_DEPLOYMENT_STATUSES.includes(current.status)) {
            return null;
        }
        if (internalStatus !== current.status && canTransitionDeploymentStatus(current.status, internalStatus)) {
            $set.status = internalStatus;
        }
    }
    if (typeof processingStage === "string" && processingStage.trim()) {
        $set.processingStage = processingStage.trim().slice(0, 80);
    }
    if (typeof progress === "number" && Number.isFinite(progress)) {
        $set.progress = Math.max(0, Math.min(100, Math.round(progress)));
    }

    return Deployment.findOneAndUpdate(
        {
            _id: oid,
            executionId,
            ...nonTerminalFilter()
        },
        { $set },
        { returnDocument: "after" }
    ).lean();
};

export const markDeploymentLive = async ({
    deploymentId,
    executionId,
    providerConfirmed = false,
    providerStatus = "live",
    liveUrl = null
}) => {
    if (providerConfirmed !== true) {
        throw new Error("Refusing to mark deployment live without explicit provider confirmation.");
    }
    const oid = toObjectId(deploymentId);
    if (!oid || !executionId) return null;

    const now = new Date();
    const existing = await Deployment.findOne({ _id: oid, executionId })
        .select({ startedAt: 1, queuedAt: 1, createdAt: 1 })
        .lean();
    const originMs = existing?.startedAt || existing?.queuedAt || existing?.createdAt || now;
    const durationMs = Math.max(0, now.getTime() - new Date(originMs).getTime());

    return Deployment.findOneAndUpdate(
        {
            _id: oid,
            executionId,
            status: { $in: ["deploying", "building", "recovery_required"] }
        },
        {
            $set: {
                status: "live",
                queueState: "none",
                providerStatus: providerStatus ? String(providerStatus).trim().slice(0, 80) : "live",
                liveUrl: liveUrl ? String(liveUrl).trim().slice(0, 500) : null,
                processingStage: "live",
                progress: 100,
                recoveryRequired: false,
                recoveryReason: null,
                lockExpiresAt: null,
                lastHeartbeatAt: now,
                completedAt: now,
                durationMs
            }
        },
        { returnDocument: "after" }
    ).lean();
};

export const markDeploymentFailed = async ({
    deploymentId,
    executionId,
    errorCode = "DEPLOYMENT_FAILED",
    message = "Deployment failed.",
    processingStage = "failed"
}) => {
    const oid = toObjectId(deploymentId);
    if (!oid || !executionId) return null;

    const now = new Date();
    const existing = await Deployment.findOne({ _id: oid, executionId })
        .select({ startedAt: 1, queuedAt: 1, createdAt: 1 })
        .lean();
    const originMs = existing?.startedAt || existing?.queuedAt || existing?.createdAt || now;
    const durationMs = Math.max(0, now.getTime() - new Date(originMs).getTime());

    return Deployment.findOneAndUpdate(
        {
            _id: oid,
            executionId,
            ...nonTerminalFilter()
        },
        {
            $set: {
                status: "failed",
                queueState: "none",
                processingStage: String(processingStage || "failed").slice(0, 80),
                errorCode: errorCode ? String(errorCode).slice(0, 80) : null,
                lastError: String(message || "Deployment failed.").slice(0, 500),
                lockExpiresAt: null,
                lastHeartbeatAt: now,
                completedAt: now,
                durationMs
            }
        },
        { returnDocument: "after" }
    ).lean();
};

export const markDeploymentRecoveryRequired = async ({
    deploymentId,
    executionId = null,
    errorCode = "RECOVERY_REQUIRED",
    reason = "Deployment requires manual or automated recovery.",
    processingStage = "recovery_required"
}) => {
    const oid = toObjectId(deploymentId);
    if (!oid) return null;

    const query = {
        _id: oid,
        ...nonTerminalFilter()
    };
    if (executionId) {
        query.executionId = executionId;
    }

    const now = new Date();
    return Deployment.findOneAndUpdate(
        query,
        {
            $set: {
                status: "recovery_required",
                queueState: "recovery_required",
                processingStage: String(processingStage || "recovery_required").slice(0, 80),
                errorCode: errorCode ? String(errorCode).slice(0, 80) : null,
                lastError: String(reason || "Recovery required.").slice(0, 500),
                recoveryRequired: true,
                recoveryReason: String(reason || "Recovery required.").slice(0, 500),
                lockExpiresAt: null,
                lastHeartbeatAt: now
            }
        },
        { returnDocument: "after" }
    ).lean();
};

export const requestDeploymentCancellation = async ({ deploymentId, userId }) => {
    const oid = toObjectId(deploymentId);
    const userOid = toObjectId(userId);
    if (!oid || !userOid) return null;

    return Deployment.findOneAndUpdate(
        {
            _id: oid,
            userId: userOid,
            ...nonTerminalFilter()
        },
        {
            $set: {
                cancellationRequestedAt: new Date(),
                processingStage: "cancellation_requested"
            }
        },
        { returnDocument: "after" }
    ).lean();
};

export const finalizeDeploymentCancelled = async ({
    deploymentId,
    executionId = null
}) => {
    const oid = toObjectId(deploymentId);
    if (!oid) return null;

    const query = {
        _id: oid,
        ...nonTerminalFilter()
    };
    if (executionId) {
        query.executionId = executionId;
    }

    const now = new Date();
    return Deployment.findOneAndUpdate(
        query,
        {
            $set: {
                status: "cancelled",
                queueState: "none",
                processingStage: "cancelled",
                lockExpiresAt: null,
                lastHeartbeatAt: now,
                completedAt: now
            }
        },
        { returnDocument: "after" }
    ).lean();
};

export const releaseDeploymentLease = async ({ deploymentId, executionId }) => {
    const oid = toObjectId(deploymentId);
    if (!oid || !executionId) return false;

    const updated = await Deployment.findOneAndUpdate(
        { _id: oid, executionId },
        {
            $set: {
                lockExpiresAt: null,
                lastHeartbeatAt: new Date()
            }
        },
        { returnDocument: "after" }
    ).lean();

    return Boolean(updated);
};
