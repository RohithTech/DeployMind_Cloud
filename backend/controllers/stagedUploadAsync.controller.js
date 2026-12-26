import { StagedUpload } from "../models/stagedUpload.model.js";
import {
    createPendingStagedUpload,
    getStagedUploadById,
    markAnalysisQueued,
    confirmAnalysisQueued,
    saveApprovedConfiguration,
    markRepositoryQueued,
    confirmRepositoryQueued,
    recordEnqueueFailure,
    isStagedUploadRetryEligible,
    requestStagedUploadCancellation
} from "../services/stagedUpload.service.js";
import {
    addAnalyzeProjectJob,
    addCreateRepositoryJob,
    buildAnalysisJobId,
    buildRepositoryJobId,
    removeProjectProcessingJob
} from "../queues/analysis.queue.js";
import {
    getOperationLogsForUpload,
    recordOperationLog
} from "../services/operationLog.service.js";
import { getRedisStatus } from "../config/redis.js";
import { cleanupPaths } from "../utils/cleanup.js";

const ensureQueueAvailable = (res) => {
    const status = getRedisStatus();
    if (!status.enabled || !status.connected) {
        res.status(503).json({
            success: false,
            code: "QUEUE_UNAVAILABLE",
            message: "Background processing queue is currently unavailable."
        });
        return false;
    }
    return true;
};

export const submitAsyncProjectAnalysis = async (req, res) => {
    if (!req.file || !req.uploadContext) {
        return res.status(400).json({
            success: false,
            code: "FILE_REQUIRED",
            message: "A .zip project archive is required under field 'file'."
        });
    }

    if (!ensureQueueAvailable(res)) {
        await cleanupPaths(req.uploadContext.uploadDir, req.uploadContext.extractDir).catch(() => {});
        return;
    }

    let pending;
    try {
        pending = await createPendingStagedUpload({
            userId: req.user.id,
            uploadContext: req.uploadContext,
            file: req.file
        });
    } catch (error) {
        await cleanupPaths(req.uploadContext.uploadDir, req.uploadContext.extractDir).catch(() => {});
        return res.status(error.status || 500).json({
            success: false,
            code: error.code || "STAGED_UPLOAD_FAILED",
            message: error.message || "Failed to stage project upload."
        });
    }

    const { uploadId } = pending;
    const analysisJobId = buildAnalysisJobId(uploadId);
    const queued = await markAnalysisQueued({
        uploadId,
        userId: req.user.id,
        analysisJobId
    });

    if (!queued) {
        return res.status(409).json({
            success: false,
            code: "INVALID_UPLOAD_STATE",
            message: "Staged upload could not be queued for analysis."
        });
    }

    try {
        await addAnalyzeProjectJob({ uploadId, replaceFailed: true });
        await confirmAnalysisQueued({ uploadId, operationId: queued.operationId });
        await recordOperationLog({
            userId: req.user.id,
            uploadId,
            operationId: queued.operationId,
            operationType: "analysis",
            stage: "analysis_queued",
            message: "Project analysis job queued.",
            metadata: { jobId: analysisJobId }
        });
        return res.status(202).json({
            success: true,
            message: "Project analysis accepted",
            uploadId,
            jobId: analysisJobId,
            status: "analysis_queued",
            progress: 0
        });
    } catch (error) {
        await recordEnqueueFailure({
            uploadId,
            operationId: queued.operationId,
            error
        }).catch(() => {});
        await recordOperationLog({
            userId: req.user.id,
            uploadId,
            operationId: queued.operationId,
            operationType: "recovery",
            stage: "recovery_required",
            level: "warn",
            message: "Analysis job enqueue failed; recovery required.",
            errorCode: error?.code || "QUEUE_SUBMISSION_FAILED",
            metadata: { jobId: analysisJobId }
        });
        return res.status(503).json({
            success: false,
            code: "QUEUE_SUBMISSION_FAILED",
            message: "Upload staged, but background analysis queue submission failed. You may retry.",
            uploadId
        });
    }
};

export const submitAsyncRepositoryCreation = async (req, res) => {
    if (!ensureQueueAvailable(res)) return;

    const { uploadId } = req.params;
    const staged = await getStagedUploadById({ uploadId, userId: req.user.id });
    if (!staged) {
        return res.status(404).json({
            success: false,
            code: "STAGED_UPLOAD_NOT_FOUND",
            message: "Staged upload not found."
        });
    }

    if (staged.status === "consumed") {
        return res.status(200).json({
            success: true,
            uploadId,
            status: "consumed",
            projectId: staged.projectId ? String(staged.projectId) : null,
            result: staged.resultSnapshot || null
        });
    }

    if (staged.status === "repository_queued" || staged.status === "consuming") {
        return res.status(200).json({
            success: true,
            uploadId,
            operationId: staged.operationId,
            jobId: staged.repositoryJobId,
            status: staged.status,
            progress: staged.processingProgress || 0
        });
    }

    if (staged.status !== "ready" && staged.status !== "retryable_failed") {
        return res.status(409).json({
            success: false,
            code: "INVALID_UPLOAD_STATE",
            message: `Cannot create repository from staged upload in '${staged.status}' state.`
        });
    }

    const approvedConfig = {
        ...(staged.validatedBuildConfig || {}),
        ...(req.body && typeof req.body === "object" ? req.body : {})
    };

    if (!approvedConfig.projectName || typeof approvedConfig.projectName !== "string") {
        return res.status(400).json({
            success: false,
            code: "INVALID_CONFIGURATION",
            message: "projectName is required."
        });
    }

    const visibility = approvedConfig.visibility === "public" ? "public" : "private";
    if (visibility === "public" && approvedConfig.publicRepoAcknowledged !== true) {
        return res.status(400).json({
            success: false,
            code: "PUBLIC_REPO_ACK_REQUIRED",
            message: "Explicit acknowledgement is required to create a public GitHub repository."
        });
    }
    approvedConfig.visibility = visibility;

    await saveApprovedConfiguration({
        uploadId,
        userId: req.user.id,
        validatedBuildConfig: approvedConfig
    });

    const operationId = staged.operationId || undefined;
    const tempOpId = operationId || `${Date.now()}`;
    const repositoryJobId = buildRepositoryJobId(uploadId, tempOpId);

    const queued = await markRepositoryQueued({
        uploadId,
        userId: req.user.id,
        repositoryJobId,
        operationId: tempOpId
    });

    if (!queued) {
        return res.status(409).json({
            success: false,
            code: "INVALID_UPLOAD_STATE",
            message: "Staged upload could not be queued for repository creation."
        });
    }

    try {
        await addCreateRepositoryJob({ uploadId, operationId: queued.operationId });
        await confirmRepositoryQueued({ uploadId, operationId: queued.operationId });
        await recordOperationLog({
            userId: req.user.id,
            uploadId,
            operationId: queued.operationId,
            operationType: "repository_creation",
            stage: "repository_accepted",
            message: "Repository creation job accepted and queued.",
            metadata: { jobId: queued.repositoryJobId }
        });
        return res.status(202).json({
            success: true,
            message: "Repository creation accepted",
            uploadId,
            operationId: queued.operationId,
            jobId: queued.repositoryJobId,
            status: "repository_queued",
            progress: 0
        });
    } catch (error) {
        await recordEnqueueFailure({
            uploadId,
            operationId: queued.operationId,
            error
        }).catch(() => {});
        await recordOperationLog({
            userId: req.user.id,
            uploadId,
            operationId: queued.operationId,
            operationType: "recovery",
            stage: "recovery_required",
            level: "warn",
            message: "Repository job enqueue failed; recovery required.",
            errorCode: error?.code || "QUEUE_SUBMISSION_FAILED",
            metadata: { jobId: queued.repositoryJobId }
        });
        return res.status(503).json({
            success: false,
            code: "QUEUE_SUBMISSION_FAILED",
            message: "Configuration saved, but repository queue submission failed. You may retry.",
            uploadId
        });
    }
};

export const getAsyncStagedUploadStatus = async (req, res) => {
    const staged = await getStagedUploadById({
        uploadId: req.params.uploadId,
        userId: req.user.id
    });
    if (!staged) {
        return res.status(404).json({
            success: false,
            code: "STAGED_UPLOAD_NOT_FOUND",
            message: "Staged upload not found."
        });
    }

    return res.status(200).json({
        success: true,
        uploadId: staged.uploadId,
        status: staged.status,
        jobId: staged.repositoryJobId || staged.analysisJobId || null,
        processingStage: staged.processingStage || null,
        progress: staged.processingProgress || 0,
        attemptCount: staged.attemptCount || 0,
        retryEligible: isStagedUploadRetryEligible(staged),
        queueState: staged.queueState || "none",
        processingStartedAt: staged.processingStartedAt || null,
        processingCompletedAt: staged.processingCompletedAt || null,
        lastProgressAt: staged.lastProgressAt || null,
        lastError: staged.lastError || null,
        projectId: staged.projectId ? String(staged.projectId) : null
    });
};

export const getAsyncStagedAnalysisResult = async (req, res) => {
    const staged = await getStagedUploadById({
        uploadId: req.params.uploadId,
        userId: req.user.id
    });
    if (!staged) {
        return res.status(404).json({
            success: false,
            code: "STAGED_UPLOAD_NOT_FOUND",
            message: "Staged upload not found."
        });
    }

    if (["uploaded", "analysis_queued", "analyzing"].includes(staged.status)) {
        return res.status(409).json({
            success: false,
            code: "ANALYSIS_IN_PROGRESS",
            message: "Project analysis is still in progress.",
            status: staged.status
        });
    }

    if (["analysis_failed", "failed", "expired", "cancelled"].includes(staged.status)) {
        return res.status(409).json({
            success: false,
            code: "ANALYSIS_UNAVAILABLE",
            message: staged.lastError || `Analysis is unavailable (${staged.status}).`,
            status: staged.status
        });
    }

    return res.status(200).json({
        success: true,
        uploadId: staged.uploadId,
        status: staged.status,
        framework: staged.detectedFramework,
        detectedFramework: staged.detectedFramework,
        projectType: staged.projectType,
        language: staged.language,
        analysisMethod: "rule-based",
        aiUsed: false,
        uploadedZipFilename: staged.originalFilename,
        packageManager: staged.validatedBuildConfig?.packageManager || null,
        rootDirectory: staged.validatedBuildConfig?.rootDirectory || ".",
        runtimeVersion: staged.validatedBuildConfig?.runtimeVersion || null,
        configuration: staged.validatedBuildConfig,
        stats: {
            zipSize: staged.zipSize,
            extractedSize: staged.extractedSize,
            eligibleFileCount: staged.eligibleFileCount,
            ignoredFileCount: staged.ignoredFileCount
        }
    });
};

export const getAsyncStagedCreationResult = async (req, res) => {
    const staged = await getStagedUploadById({
        uploadId: req.params.uploadId,
        userId: req.user.id
    });
    if (!staged) {
        return res.status(404).json({
            success: false,
            code: "STAGED_UPLOAD_NOT_FOUND",
            message: "Staged upload not found."
        });
    }

    if (staged.status !== "consumed") {
        return res.status(409).json({
            success: false,
            code: "PROJECT_NOT_CREATED",
            message: `Project creation is not complete (status: ${staged.status}).`,
            status: staged.status
        });
    }

    return res.status(200).json({
        success: true,
        uploadId: staged.uploadId,
        status: staged.status,
        projectId: staged.projectId ? String(staged.projectId) : null,
        commitSha: staged.commitSha || null,
        treeSha: staged.treeSha || null,
        detectedFramework: staged.detectedFramework,
        configuration: staged.validatedBuildConfig,
        result: staged.resultSnapshot || null
    });
};

export const listUserStagedOperations = async (req, res) => {
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const items = await StagedUpload.find(
        {
            userId: req.user.id,
            status: {
                $in: [
                    "uploaded",
                    "analysis_queued",
                    "analyzing",
                    "ready",
                    "analysis_failed",
                    "repository_queued",
                    "consuming",
                    "retryable_failed",
                    "consumed"
                ]
            }
        },
        {
            uploadId: 1,
            originalFilename: 1,
            status: 1,
            processingStage: 1,
            processingProgress: 1,
            detectedFramework: 1,
            projectId: 1,
            expiresAt: 1,
            createdAt: 1,
            updatedAt: 1
        }
    )
        .sort({ updatedAt: -1 })
        .limit(limit)
        .lean();

    return res.status(200).json({
        success: true,
        count: items.length,
        operations: items
    });
};

export const retryAsyncStagedOperation = async (req, res) => {
    if (!ensureQueueAvailable(res)) return;

    const { uploadId } = req.params;
    const staged = await getStagedUploadById({ uploadId, userId: req.user.id });
    if (!staged) {
        return res.status(404).json({
            success: false,
            code: "STAGED_UPLOAD_NOT_FOUND",
            message: "Staged upload not found."
        });
    }

    if (!isStagedUploadRetryEligible(staged)) {
        return res.status(409).json({
            success: false,
            code: "RETRY_NOT_ELIGIBLE",
            message: `Staged upload in '${staged.status}' state is not eligible for retry.`
        });
    }

    if (staged.status === "analysis_failed") {
        const analysisJobId = buildAnalysisJobId(uploadId);
        const queued = await markAnalysisQueued({ uploadId, userId: req.user.id, analysisJobId });
        if (!queued) {
            return res.status(409).json({
                success: false,
                code: "RETRY_CONFLICT",
                message: "Unable to queue analysis retry."
            });
        }
        await addAnalyzeProjectJob({ uploadId, replaceFailed: true });
        await confirmAnalysisQueued({ uploadId, operationId: queued.operationId });
        return res.status(202).json({
            success: true,
            uploadId,
            jobId: analysisJobId,
            status: "analysis_queued",
            progress: 0
        });
    }

    const opId = `${Date.now()}`;
    const repositoryJobId = buildRepositoryJobId(uploadId, opId);
    const queued = await markRepositoryQueued({
        uploadId,
        userId: req.user.id,
        repositoryJobId,
        operationId: opId
    });
    if (!queued) {
        return res.status(409).json({
            success: false,
            code: "RETRY_CONFLICT",
            message: "Unable to queue repository retry."
        });
    }
    await addCreateRepositoryJob({ uploadId, operationId: queued.operationId });
    await confirmRepositoryQueued({ uploadId, operationId: queued.operationId });
    return res.status(202).json({
        success: true,
        uploadId,
        operationId: queued.operationId,
        jobId: repositoryJobId,
        status: "repository_queued",
        progress: 0
    });
};

export const cancelAsyncStagedOperation = async (req, res) => {
    const { uploadId } = req.params;
    const staged = await getStagedUploadById({ uploadId, userId: req.user.id });
    if (!staged) {
        return res.status(404).json({
            success: false,
            code: "STAGED_UPLOAD_NOT_FOUND",
            message: "Staged upload not found."
        });
    }

    if (staged.status === "cancelled") {
        return res.status(200).json({
            success: true,
            uploadId,
            status: "cancelled",
            message: "Project operation is already cancelled."
        });
    }

    if (staged.status === "consumed") {
        return res.status(409).json({
            success: false,
            code: "ALREADY_CONSUMED",
            message: "Completed projects cannot be cancelled via staged upload cancellation."
        });
    }

    const redisStatus = getRedisStatus();
    if (redisStatus.enabled && redisStatus.connected) {
        if (staged.analysisJobId) {
            await removeProjectProcessingJob(staged.analysisJobId).catch(() => {});
        }
        if (staged.repositoryJobId) {
            await removeProjectProcessingJob(staged.repositoryJobId).catch(() => {});
        }
    }

    try {
        const result = await requestStagedUploadCancellation({
            uploadId,
            userId: req.user.id
        });
        if (result.status === "cancellation_requested") {
            return res.status(202).json({
                success: true,
                uploadId,
                status: "cancellation_requested",
                message: "Cancellation requested. Background processing will stop safely."
            });
        }
        return res.status(200).json({
            success: true,
            uploadId,
            status: "cancelled",
            message: "Project operation cancelled successfully."
        });
    } catch (error) {
        return res.status(error.status || 500).json({
            success: false,
            code: error.code || "CANCELLATION_FAILED",
            message: error.message || "Failed to cancel project operation."
        });
    }
};

export const getAsyncStagedOperationLogs = async (req, res) => {
    const { uploadId } = req.params;
    const staged = await getStagedUploadById({ uploadId, userId: req.user.id });
    if (!staged) {
        return res.status(404).json({
            success: false,
            code: "STAGED_UPLOAD_NOT_FOUND",
            message: "Staged upload not found."
        });
    }

    const logs = await getOperationLogsForUpload({
        uploadId,
        userId: req.user.id,
        limit: req.query.limit
    });

    return res.status(200).json({
        success: true,
        uploadId,
        count: logs.length,
        logs
    });
};
