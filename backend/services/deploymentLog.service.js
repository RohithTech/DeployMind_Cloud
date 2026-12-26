import mongoose from "mongoose";

import { DeploymentLog } from "../models/deploymentLog.model.js";
import { redactSensitiveMessage } from "../utils/analysisLogger.js";

const MAX_LOG_MESSAGE_LEN = 2000;
const MAX_SEQUENCE_RETRIES = 3;
const DEFAULT_POLL_LIMIT = 100;
const MAX_POLL_LIMIT = 200;

export const DEPLOYMENT_LOG_STAGES = Object.freeze({
    ACCEPTED: "deployment_accepted",
    WORKER_STARTED: "worker_started",
    CONFIG_VALIDATED: "configuration_validated",
    PROVIDER_PREPARATION: "provider_preparation",
    PROVIDER_DEPLOYMENT_REQUESTED: "provider_deployment_requested",
    BUILD_STARTED: "build_started",
    PROVIDER_STATUS_CHANGED: "provider_status_changed",
    COMPLETED: "deployment_completed",
    FAILED: "deployment_failed",
    RECOVERY_REQUIRED: "recovery_required"
});

const sanitizeLogMessage = (rawMessage) => {
    const text = String(rawMessage || "")
        .replace(/\r?\n\s+at\s+.+/g, "") // strip stack trace frames
        .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
        .replace(/\b(?:gh[pousr]_|github_pat_|rnd_|cfut_|AKIA|sk_live_|sk-proj-)[A-Za-z0-9_-]+\b/g, "[REDACTED]")
        .replace(/([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|API_KEY|PRIVATE_KEY)[A-Z0-9_]*\s*[=:]\s*)[^\s,;]+/gi, "$1[REDACTED]");
    return redactSensitiveMessage(text).trim().slice(0, MAX_LOG_MESSAGE_LEN);
};

const toObjectId = (id) => {
    if (id instanceof mongoose.Types.ObjectId) return id;
    if (typeof id === "string" && mongoose.isValidObjectId(id)) {
        return new mongoose.Types.ObjectId(id);
    }
    return null;
};

/**
 * Appends a sanitized, strictly sequenced log entry to `deployment_logs`.
 * Best-effort: never throws or interrupts deployment execution.
 */
export const appendDeploymentLog = async ({
    deploymentId,
    projectId,
    userId,
    provider,
    level = "info",
    stage = null,
    message,
    timestamp = new Date()
}) => {
    try {
        const depOid = toObjectId(deploymentId);
        const projOid = toObjectId(projectId);
        const userOid = toObjectId(userId);
        if (!depOid || !projOid || !userOid || !provider || !message) {
            return null;
        }

        const safeMessage = sanitizeLogMessage(message);
        if (!safeMessage) return null;

        const safeLevel = ["info", "warn", "error"].includes(level) ? level : "info";
        const safeStage = stage ? String(stage).trim().slice(0, 80) : null;

        for (let attempt = 0; attempt < MAX_SEQUENCE_RETRIES; attempt += 1) {
            const latest = await DeploymentLog.findOne({ deploymentId: depOid })
                .sort({ sequence: -1 })
                .select({ sequence: 1 })
                .lean();
            const nextSequence = latest ? latest.sequence + 1 : 1;

            try {
                return await DeploymentLog.create({
                    deploymentId: depOid,
                    projectId: projOid,
                    userId: userOid,
                    provider,
                    sequence: nextSequence,
                    level: safeLevel,
                    stage: safeStage,
                    message: safeMessage,
                    timestamp
                });
            } catch (error) {
                if (error?.code === 11000 && attempt < MAX_SEQUENCE_RETRIES - 1) {
                    continue;
                }
                return null;
            }
        }
        return null;
    } catch {
        return null;
    }
};

/**
 * Retrieves deployment logs incrementally using `afterSequence` cursor.
 */
export const getDeploymentLogs = async ({
    deploymentId,
    userId,
    afterSequence = 0,
    limit = DEFAULT_POLL_LIMIT
}) => {
    const depOid = toObjectId(deploymentId);
    const userOid = toObjectId(userId);
    if (!depOid || !userOid) {
        return { logs: [], lastSequence: Math.max(0, Number(afterSequence) || 0), count: 0 };
    }

    const minSeq = Number.isFinite(Number(afterSequence))
        ? Math.max(0, Math.floor(Number(afterSequence)))
        : 0;
    const safeLimit = Math.min(
        MAX_POLL_LIMIT,
        Math.max(1, Number(limit) || DEFAULT_POLL_LIMIT)
    );

    const logs = await DeploymentLog.find({
        deploymentId: depOid,
        userId: userOid,
        sequence: { $gt: minSeq }
    })
        .sort({ sequence: 1 })
        .limit(safeLimit)
        .select("-__v")
        .lean();

    const lastSequence =
        logs.length > 0 ? logs[logs.length - 1].sequence : minSeq;

    return {
        logs,
        lastSequence,
        count: logs.length
    };
};
