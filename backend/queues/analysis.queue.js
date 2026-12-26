import { Queue } from "bullmq";
import {
  getRedisProducerConnection,
  getRedisStatus,
  getQueueSettings
} from "../config/redis.js";

export const PROJECT_PROCESSING_QUEUE_NAME = "deploymind-project-processing";
export const PRODUCTION_WORKER_HEARTBEAT_KEY =
  "deploymind-project-processing:worker:heartbeat";
export const PROJECT_PROCESSING_JOB_TYPES = Object.freeze({
  ANALYZE_PROJECT: "analyze-project",
  CREATE_REPOSITORY: "create-repository"
});

let projectProcessingQueue = null;

export const buildAnalysisJobId = (uploadId) => {
  const safeId = String(uploadId || "").trim();
  if (!safeId || safeId.includes(":")) {
    throw new Error("Invalid uploadId for deterministic analysis job ID.");
  }
  return `analysis-${safeId}`;
};

export const buildRepositoryJobId = (uploadId, operationId) => {
  const safeUploadId = String(uploadId || "").trim();
  const safeOpId = String(operationId || "").trim();
  if (!safeUploadId || !safeOpId || safeUploadId.includes(":") || safeOpId.includes(":")) {
    throw new Error("Invalid identifiers for deterministic repository job ID.");
  }
  return `repository-${safeUploadId}-${safeOpId}`;
};

export const createProjectProcessingQueue = () => {
  if (projectProcessingQueue) {
    return projectProcessingQueue;
  }

  const status = getRedisStatus();
  if (!status.enabled) {
    const err = new Error("Queue processing is disabled (QUEUE_ENABLED is not true).");
    err.code = "QUEUE_DISABLED";
    err.status = 503;
    throw err;
  }

  const settings = getQueueSettings();
  projectProcessingQueue = new Queue(PROJECT_PROCESSING_QUEUE_NAME, {
    connection: getRedisProducerConnection(),
    prefix: settings.prefix,
    defaultJobOptions: {
      attempts: settings.maxAttempts,
      backoff: {
        type: "exponential",
        delay: settings.backoffMs
      },
      removeOnComplete: {
        age: 3600,
        count: 100
      },
      removeOnFail: {
        age: 86400,
        count: 100
      }
    }
  });

  let lastQueueErrorLogAt = 0;
  projectProcessingQueue.on("error", (error) => {
    const now = Date.now();
    if (now - lastQueueErrorLogAt >= 30000) {
      lastQueueErrorLogAt = now;
      console.warn(
        `[AnalysisQueue] Redis error (${error?.code || error?.message || "unknown"})`
      );
    }
  });

  return projectProcessingQueue;
};

export const addAnalyzeProjectJob = async ({ uploadId, replaceFailed = false }) => {
  const queue = createProjectProcessingQueue();
  const jobId = buildAnalysisJobId(uploadId);

  if (replaceFailed) {
    const existing = await queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === "failed") {
        await existing.remove();
      } else if (state === "waiting" || state === "active" || state === "delayed") {
        return existing;
      }
    }
  }

  return queue.add(
    PROJECT_PROCESSING_JOB_TYPES.ANALYZE_PROJECT,
    { uploadId },
    {
      jobId,
      attempts: getQueueSettings().maxAttempts
    }
  );
};

export const addCreateRepositoryJob = async ({ uploadId, operationId }) => {
  const queue = createProjectProcessingQueue();
  const jobId = buildRepositoryJobId(uploadId, operationId);

  return queue.add(
    PROJECT_PROCESSING_JOB_TYPES.CREATE_REPOSITORY,
    { uploadId, operationId },
    {
      jobId,
      attempts: 1 // Conservative: do not auto-retry GitHub repo creation without reconciliation
    }
  );
};

export const getProjectProcessingJob = async (jobId) => {
  const queue = createProjectProcessingQueue();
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

export const getProjectProcessingQueueCounts = async () => {
  const queue = createProjectProcessingQueue();
  return queue.getJobCounts("waiting", "active", "completed", "failed", "delayed");
};

export const closeProjectProcessingQueue = async () => {
  if (!projectProcessingQueue) {
    return;
  }
  await projectProcessingQueue.close();
  projectProcessingQueue = null;
};

export const removeProjectProcessingJob = async (jobId) => {
  if (!jobId) {
    return { removed: false, state: "not_found" };
  }
  const queue = createProjectProcessingQueue();
  const job = await queue.getJob(jobId);
  if (!job) {
    return { removed: false, state: "not_found" };
  }
  const state = await job.getState();
  if (state === "active") {
    // Never forcibly remove a locked active job; cooperative cancellation handles it.
    return { removed: false, state: "active" };
  }
  if (["waiting", "delayed", "failed", "completed"].includes(state)) {
    await job.remove();
    return { removed: true, state };
  }
  return { removed: false, state };
};
