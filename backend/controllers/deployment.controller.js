import mongoose from "mongoose";

import { Deployment } from "../models/deployment.model.js";
import { DeploymentError } from "../models/deploymentError.model.js";
import { reserveAndEnqueueDeployment } from "../services/deploymentQueue.service.js";
import {
    appendDeploymentLog,
    getDeploymentLogs,
    DEPLOYMENT_LOG_STAGES
} from "../services/deploymentLog.service.js";
import { getDeploymentProviderAdapter } from "../services/deploymentProviderAdapter.js";
import { ValidationError } from "../utils/fileValidator.js";

const isValidObjectId = (id) =>
    typeof id === "string" && /^[a-fA-F0-9]{24}$/.test(id) && mongoose.isValidObjectId(id);

const toMs = (value) => {
    if (!value) return null;
    const ts = new Date(value).getTime();
    return Number.isFinite(ts) ? ts : null;
};

export const computeDeploymentTimings = (doc) => {
    const queuedMs = toMs(doc.queuedAt) ?? toMs(doc.createdAt);
    const startedMs = toMs(doc.startedAt);
    const completedMs = toMs(doc.completedAt);

    const queueWaitMs =
        queuedMs !== null && startedMs !== null && startedMs >= queuedMs
            ? startedMs - queuedMs
            : null;
    const executionDurationMs =
        startedMs !== null && completedMs !== null && completedMs >= startedMs
            ? completedMs - startedMs
            : null;
    const totalDurationMs =
        queuedMs !== null && completedMs !== null && completedMs >= queuedMs
            ? completedMs - queuedMs
            : doc.durationMs ?? null;

    return {
        queueWaitMs,
        executionDurationMs,
        providerDeploymentDurationMs: null,
        totalDurationMs
    };
};

const formatDeploymentSummary = (doc) => ({
    deploymentId: String(doc._id),
    projectId: String(doc.projectId),
    versionId: doc.versionId ? String(doc.versionId) : null,
    versionNumber: doc.versionNumber ?? null,
    provider: doc.provider,
    commitSha: doc.commitSha || null,
    status: doc.status,
    providerStatus: doc.providerStatus || null,
    queueState: doc.queueState || "none",
    jobId: doc.jobId || null,
    providerServiceId: doc.providerServiceId || null,
    providerDeploymentId: doc.providerDeploymentId || null,
    liveUrl: doc.liveUrl || null,
    progress: doc.progress || 0,
    processingStage: doc.processingStage || null,
    attemptCount: doc.attemptCount || 0,
    errorCode: doc.errorCode || null,
    lastError: doc.lastError || null,
    recoveryRequired: Boolean(doc.recoveryRequired),
    durationMs: doc.durationMs ?? null,
    timings: computeDeploymentTimings(doc),
    queuedAt: doc.queuedAt || null,
    startedAt: doc.startedAt || null,
    completedAt: doc.completedAt || null,
    createdAt: doc.createdAt || null,
    updatedAt: doc.updatedAt || null
});

const handleDeploymentError = (res, error, fallbackCode, fallbackMessage) => {
    if (error instanceof ValidationError || (error && typeof error.status === "number" && error.code)) {
        return res.status(error.status || 400).json({
            success: false,
            code: error.code || fallbackCode,
            message: error.message || fallbackMessage,
            ...(error.details !== undefined ? { details: error.details } : {})
        });
    }
    return res.status(500).json({
        success: false,
        code: fallbackCode,
        message: fallbackMessage
    });
};

export const submitAsyncDeployment = async (req, res) => {
    try {
        const projectId =
            req.body && typeof req.body.projectId === "string"
                ? req.body.projectId.trim()
                : "";
        const provider =
            req.body && typeof req.body.provider === "string"
                ? req.body.provider.trim().toLowerCase()
                : "render";
        const versionId =
            req.body && typeof req.body.versionId === "string" && req.body.versionId.trim()
                ? req.body.versionId.trim()
                : null;

        if (!isValidObjectId(projectId)) {
            return res.status(400).json({
                success: false,
                code: "INVALID_PROJECT_ID",
                message: "A valid projectId is required."
            });
        }

        // Only registered provider adapters (Render in Phase 11.3) may be submitted asynchronously.
        const adapter = getDeploymentProviderAdapter(provider);
        if (!adapter) {
            return res.status(501).json({
                success: false,
                code: "PROVIDER_ADAPTER_NOT_IMPLEMENTED",
                message: `Asynchronous deployment for provider '${provider}' is not enabled yet.`
            });
        }

        const result = await reserveAndEnqueueDeployment({
            projectId,
            userId: req.user.id,
            role: req.user.role,
            provider,
            versionId
        });

        await appendDeploymentLog({
            deploymentId: result.deploymentId,
            projectId: result.projectId,
            userId: req.user.id,
            provider: result.provider,
            stage: DEPLOYMENT_LOG_STAGES.ACCEPTED,
            message: `Deployment accepted and queued for ${result.provider}.`
        });

        return res.status(202).json({
            success: true,
            message: "Deployment accepted",
            deployment: result
        });
    } catch (error) {
        return handleDeploymentError(
            res,
            error,
            "DEPLOYMENT_SUBMISSION_FAILED",
            "Failed to submit deployment."
        );
    }
};

export const listUserDeployments = async (req, res) => {
    try {
        const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
        const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
        const skip = (page - 1) * limit;

        const filter = { userId: req.user.id };
        if (typeof req.query.projectId === "string" && isValidObjectId(req.query.projectId.trim())) {
            filter.projectId = new mongoose.Types.ObjectId(req.query.projectId.trim());
        }
        if (typeof req.query.provider === "string" && ["render", "cloudflare"].includes(req.query.provider.trim().toLowerCase())) {
            filter.provider = req.query.provider.trim().toLowerCase();
        }
        if (typeof req.query.status === "string" && req.query.status.trim()) {
            filter.status = req.query.status.trim().toLowerCase();
        }

        const [docs, total] = await Promise.all([
            Deployment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
            Deployment.countDocuments(filter)
        ]);

        return res.status(200).json({
            success: true,
            deployments: docs.map(formatDeploymentSummary),
            pagination: {
                page,
                limit,
                total,
                totalPages: total === 0 ? 0 : Math.ceil(total / limit)
            }
        });
    } catch (error) {
        return handleDeploymentError(
            res,
            error,
            "DEPLOYMENT_LIST_FAILED",
            "Failed to list deployments."
        );
    }
};

export const getDeploymentById = async (req, res) => {
    try {
        const { deploymentId } = req.params;
        if (!isValidObjectId(deploymentId)) {
            return res.status(400).json({
                success: false,
                code: "INVALID_DEPLOYMENT_ID",
                message: "Invalid deployment ID."
            });
        }

        const doc = await Deployment.findOne({
            _id: deploymentId,
            userId: req.user.id
        }).lean();

        if (!doc) {
            return res.status(404).json({
                success: false,
                code: "DEPLOYMENT_NOT_FOUND",
                message: "Deployment not found."
            });
        }

        return res.status(200).json({
            success: true,
            deployment: formatDeploymentSummary(doc)
        });
    } catch (error) {
        return handleDeploymentError(
            res,
            error,
            "DEPLOYMENT_FETCH_FAILED",
            "Failed to retrieve deployment."
        );
    }
};

export const getDeploymentLogsEndpoint = async (req, res) => {
    try {
        const { deploymentId } = req.params;
        if (!isValidObjectId(deploymentId)) {
            return res.status(400).json({
                success: false,
                code: "INVALID_DEPLOYMENT_ID",
                message: "Invalid deployment ID."
            });
        }

        const exists = await Deployment.exists({
            _id: deploymentId,
            userId: req.user.id
        });
        if (!exists) {
            return res.status(404).json({
                success: false,
                code: "DEPLOYMENT_NOT_FOUND",
                message: "Deployment not found."
            });
        }

        const result = await getDeploymentLogs({
            deploymentId,
            userId: req.user.id,
            afterSequence: req.query.afterSequence,
            limit: req.query.limit
        });

        return res.status(200).json({
            success: true,
            deploymentId,
            count: result.count,
            lastSequence: result.lastSequence,
            logs: result.logs
        });
    } catch (error) {
        return handleDeploymentError(
            res,
            error,
            "DEPLOYMENT_LOGS_FAILED",
            "Failed to retrieve deployment logs."
        );
    }
};

export const getDeploymentErrorsEndpoint = async (req, res) => {
    try {
        const { deploymentId } = req.params;
        if (!isValidObjectId(deploymentId)) {
            return res.status(400).json({
                success: false,
                code: "INVALID_DEPLOYMENT_ID",
                message: "Invalid deployment ID."
            });
        }

        const exists = await Deployment.exists({
            _id: deploymentId,
            userId: req.user.id
        });
        if (!exists) {
            return res.status(404).json({
                success: false,
                code: "DEPLOYMENT_NOT_FOUND",
                message: "Deployment not found."
            });
        }

        const errors = await DeploymentError.find({
            deploymentId,
            userId: req.user.id
        })
            .sort({ createdAt: -1 })
            .select("-__v")
            .lean();

        return res.status(200).json({
            success: true,
            deploymentId,
            count: errors.length,
            errors
        });
    } catch (error) {
        return handleDeploymentError(
            res,
            error,
            "DEPLOYMENT_ERRORS_FAILED",
            "Failed to retrieve deployment errors."
        );
    }
};
