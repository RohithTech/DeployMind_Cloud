import { Queue } from "bullmq";
import {
    getRedisProducerConnection,
    getRedisStatus,
    getQueueSettings
} from "../config/redis.js";

export const DEPLOYMENT_QUEUE_NAME = "deploymind-deployment";
export const DEPLOYMENT_WORKER_HEARTBEAT_KEY =
    "deploymind-deployment:worker:heartbeat";
export const DEPLOYMENT_JOB_TYPES = Object.freeze({
    DEPLOY_PROJECT: "deploy-project"
});

export const DEPLOYMENT_QUEUE_DEFAULTS = Object.freeze({
    workerConcurrency: 1,
    attempts: 1,
    backoffType: "exponential",
    backoffDelayMs: 5000,
    removeOnCompleteAgeSeconds: 3600,
    removeOnCompleteCount: 100,
    removeOnFailAgeSeconds: 86400,
    removeOnFailCount: 100
});

let deploymentQueue = null;

export const buildDeploymentJobId = (deploymentId) => {
    const safeId = String(deploymentId || "").trim();
    if (!safeId || safeId.includes(":")) {
        throw new Error("Invalid deploymentId for deterministic deployment job ID.");
    }
    if (!/^[a-fA-F0-9]{24}$/.test(safeId)) {
        throw new Error("deploymentId must be a valid 24-character hex ObjectId string.");
    }
    return `deployment-${safeId}`;
};

export const getDeploymentQueue = () => {
    if (deploymentQueue) {
        return deploymentQueue;
    }

    const status = getRedisStatus();
    if (!status.enabled) {
        const err = new Error("Queue processing is disabled (QUEUE_ENABLED is not true).");
        err.code = "QUEUE_DISABLED";
        err.status = 503;
        throw err;
    }

    const settings = getQueueSettings();
    deploymentQueue = new Queue(DEPLOYMENT_QUEUE_NAME, {
        connection: getRedisProducerConnection(),
        prefix: settings.prefix,
        defaultJobOptions: {
            attempts: DEPLOYMENT_QUEUE_DEFAULTS.attempts,
            backoff: {
                type: DEPLOYMENT_QUEUE_DEFAULTS.backoffType,
                delay: settings.backoffMs || DEPLOYMENT_QUEUE_DEFAULTS.backoffDelayMs
            },
            removeOnComplete: {
                age: DEPLOYMENT_QUEUE_DEFAULTS.removeOnCompleteAgeSeconds,
                count: DEPLOYMENT_QUEUE_DEFAULTS.removeOnCompleteCount
            },
            removeOnFail: {
                age: DEPLOYMENT_QUEUE_DEFAULTS.removeOnFailAgeSeconds,
                count: DEPLOYMENT_QUEUE_DEFAULTS.removeOnFailCount
            }
        }
    });

    let lastQueueErrorLogAt = 0;
    deploymentQueue.on("error", (error) => {
        const now = Date.now();
        if (now - lastQueueErrorLogAt >= 30000) {
            lastQueueErrorLogAt = now;
            console.warn(
                `[DeploymentQueue] Redis error (${error?.code || error?.message || "unknown"})`
            );
        }
    });

    return deploymentQueue;
};

export const addDeploymentJob = async (deploymentId) => {
    const safeDeploymentId = String(deploymentId || "").trim();
    const jobId = buildDeploymentJobId(safeDeploymentId);
    const queue = getDeploymentQueue();

    return queue.add(
        DEPLOYMENT_JOB_TYPES.DEPLOY_PROJECT,
        {
            deploymentId: safeDeploymentId
        },
        {
            jobId,
            // Conservative retry policy until provider-side reconciliation is implemented.
            attempts: DEPLOYMENT_QUEUE_DEFAULTS.attempts
        }
    );
};

export const getDeploymentJob = async (jobId) => {
    if (!jobId) {
        return null;
    }
    const queue = getDeploymentQueue();
    const job = await queue.getJob(jobId);
    if (!job) {
        return null;
    }
    const state = await job.getState();
    return {
        id: job.id,
        name: job.name,
        state,
        progress: job.progress,
        attemptsMade: job.attemptsMade,
        timestamp: job.timestamp,
        processedOn: job.processedOn || null,
        finishedOn: job.finishedOn || null
    };
};

export const getDeploymentQueueCounts = async () => {
    const queue = getDeploymentQueue();
    return queue.getJobCounts("waiting", "active", "completed", "failed", "delayed");
};

export const closeDeploymentQueue = async () => {
    if (!deploymentQueue) {
        return;
    }
    await deploymentQueue.close();
    deploymentQueue = null;
};
