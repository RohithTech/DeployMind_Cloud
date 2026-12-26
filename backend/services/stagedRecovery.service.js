import {
    findStagedUploadsRequiringRecovery,
    confirmAnalysisQueued,
    confirmRepositoryQueued
} from "./stagedUpload.service.js";
import {
    getProjectProcessingJob,
    buildAnalysisJobId,
    buildRepositoryJobId
} from "../queues/analysis.queue.js";
import { recordOperationLog } from "./operationLog.service.js";
import { getRedisStatus } from "../config/redis.js";

let recoveryInFlight = false;

export const recoverStagedOperations = async ({ limit = 25 } = {}) => {
    if (recoveryInFlight) {
        return { skipped: true, recovered: 0 };
    }

    const redisStatus = getRedisStatus();
    if (!redisStatus.enabled || !redisStatus.connected) {
        return { skipped: true, recovered: 0 };
    }

    recoveryInFlight = true;
    let recovered = 0;

    try {
        const candidates = await findStagedUploadsRequiringRecovery({ limit });
        for (const staged of candidates) {
            if (
                staged.status === "cancelled" ||
                staged.processingStage === "cancellation_requested"
            ) {
                continue;
            }
            try {
                if (staged.queueState === "analysis_pending_enqueue") {
                    const jobId = staged.analysisJobId || buildAnalysisJobId(staged.uploadId);
                    const job = await getProjectProcessingJob(jobId).catch(() => null);
                    if (job && staged.operationId) {
                        await confirmAnalysisQueued({
                            uploadId: staged.uploadId,
                            operationId: staged.operationId
                        });
                        recovered += 1;
                        await recordOperationLog({
                            userId: staged.userId,
                            uploadId: staged.uploadId,
                            operationId: staged.operationId,
                            operationType: "recovery",
                            stage: "recovery_completed",
                            message: "Confirmed pending analysis job in queue.",
                            metadata: { jobId, previousQueueState: staged.queueState }
                        });
                    }
                } else if (staged.queueState === "repository_pending_enqueue" && staged.operationId) {
                    const jobId = staged.repositoryJobId || buildRepositoryJobId(staged.uploadId, staged.operationId);
                    const job = await getProjectProcessingJob(jobId).catch(() => null);
                    if (job) {
                        await confirmRepositoryQueued({
                            uploadId: staged.uploadId,
                            operationId: staged.operationId
                        });
                        recovered += 1;
                        await recordOperationLog({
                            userId: staged.userId,
                            uploadId: staged.uploadId,
                            operationId: staged.operationId,
                            operationType: "recovery",
                            stage: "recovery_completed",
                            message: "Confirmed pending repository job in queue.",
                            metadata: { jobId, previousQueueState: staged.queueState }
                        });
                    }
                }
            } catch (error) {
                await recordOperationLog({
                    userId: staged.userId,
                    uploadId: staged.uploadId,
                    operationId: staged.operationId || null,
                    operationType: "recovery",
                    stage: "recovery_failed",
                    level: "error",
                    message: error?.message || "Failed to recover staged operation.",
                    errorCode: error?.code || "RECOVERY_FAILED",
                    metadata: { previousQueueState: staged.queueState || null }
                });
            }
        }
        return { skipped: false, recovered };
    } finally {
        recoveryInFlight = false;
    }
};
