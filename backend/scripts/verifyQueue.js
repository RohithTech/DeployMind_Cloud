import { QueueEvents } from "bullmq";

import {
  getRedisProducerConnection,
  getRedisQueueEventsConnection,
  pingRedis,
  verifyNoEvictionPolicy,
  closeRedisConnections
} from "../config/redis.js";
import {
  createDiagnosticQueue,
  closeDiagnosticQueue,
  addDiagnosticJob,
  DIAGNOSTIC_QUEUE_NAME,
  DIAGNOSTIC_QUEUE_PREFIX,
  DIAGNOSTIC_WORKER_HEARTBEAT_KEY
} from "../queues/test.queue.js";

const completionWaitMs = 20000;
const totalTimeoutMs = 30000;
const pollIntervalMs = 500;
const expectedProgress = [25, 50, 75, 100];
const expectedResult = {
  success: true,
  message: "BullMQ worker processed the job successfully"
};
const sensitivePatterns = [
  /rediss?:\/\/[^\s"'`]+/gi,
  /((?:password|passwd|token|secret|authorization)\s*[=:]\s*)[^\s,;]+/gi,
  /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi
];

const sanitizeText = (value) => {
  let sanitized = String(value || "Unknown error");
  for (const pattern of sensitivePatterns) {
    sanitized = sanitized.replace(pattern, (match, prefix) =>
      prefix ? `${prefix}[REDACTED]` : "[REDACTED]"
    );
  }
  return sanitized;
};

const getApplicationStackLocation = (error) => {
  const lines = String(error?.stack || "").split("\n").slice(1);
  const appFrame = lines.find((line) =>
    /backend[\\/](?:scripts|config|queues|workers)[\\/]/i.test(line)
  );
  return appFrame ? sanitizeText(appFrame.trim()) : "unavailable";
};

const logDiagnosticError = ({ stage, error, jobId, startedAt }) => {
  console.error(`[Queue] Verification failed at stage: ${stage}`);
  console.error(`[Queue] Error name: ${error?.name || "Error"}`);
  console.error(
    `[Queue] Error code: ${sanitizeText(error?.code || "unavailable")}`
  );
  console.error(`[Queue] Error message: ${sanitizeText(error?.message)}`);
  console.error(`[Queue] Diagnostic job ID: ${jobId || "not created"}`);
  console.error(`[Queue] Elapsed time: ${Date.now() - startedAt}ms`);
  console.error(
    `[Queue] Application stack location: ${getApplicationStackLocation(error)}`
  );
};

const waitForTerminalJobState = async (queue, jobId, deadline) => {
  let latestJob = null;
  let latestState = "unknown";

  while (Date.now() < deadline) {
    latestJob = await queue.getJob(jobId);
    if (!latestJob) {
      return { job: null, state: "missing" };
    }

    latestState = await latestJob.getState();
    if (latestState === "completed" || latestState === "failed") {
      return { job: latestJob, state: latestState };
    }

    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(pollIntervalMs, deadline - Date.now()))
    );
  }

  return { job: latestJob, state: latestState };
};

const logJobSnapshot = (job, state) => {
  console.error(`[Queue] Current job state: ${state}`);
  console.error(`[Queue] Attempts made: ${job?.attemptsMade ?? "unavailable"}`);
  console.error(`[Queue] Finished timestamp: ${job?.finishedOn ?? "unavailable"}`);
  if (state === "failed") {
    console.error(
      `[Queue] Failed reason: ${sanitizeText(job?.failedReason || "unavailable")}`
    );
  }
};

const run = async () => {
  const startedAt = Date.now();
  let stage = "redis_connection";
  let jobId = null;
  let queueEvents = null;
  let queue = null;
  let verificationError = null;
  let result = null;
  let completedEventJobId = null;
  let jobStartedAt = null;
  let workerAvailable = false;
  const observedProgress = new Set();
  const deadline = startedAt + totalTimeoutMs;

  if (String(process.env.QUEUE_ENABLED || "false").trim().toLowerCase() !== "true") {
    console.error("[Queue] Verification unavailable: QUEUE_ENABLED is false");
    process.exitCode = 1;
    return;
  }

  try {
    console.log("[Queue] Connecting to Redis...");
    const producerConnection = getRedisProducerConnection();
    const ping = await pingRedis(producerConnection);
    if (ping !== "PONG") {
      throw new Error("Redis PING did not return PONG");
    }
    console.log("[Queue] Redis connected");
    console.log("[Queue] Redis PING response: PONG");
    const evictionPolicy = await verifyNoEvictionPolicy(producerConnection);
    console.log(
      `[Queue] Redis maxmemory-policy: ${evictionPolicy || "unverified"}`
    );

    stage = "queue_initialization";
    queue = createDiagnosticQueue();
    await queue.waitUntilReady();
    console.log("[Queue] Diagnostic queue initialized");

    stage = "worker_availability";
    workerAvailable = Boolean(
      await producerConnection.get(DIAGNOSTIC_WORKER_HEARTBEAT_KEY)
    );
    if (!workerAvailable) {
      throw new Error(
        "Diagnostic worker is not running. Start it using npm run worker:test."
      );
    }
    console.log("[Queue] Diagnostic worker available");

    stage = "queueevents_initialization";
    queueEvents = new QueueEvents(DIAGNOSTIC_QUEUE_NAME, {
      connection: getRedisQueueEventsConnection(),
      prefix: DIAGNOSTIC_QUEUE_PREFIX,
      blockingTimeout: 10000
    });
    queueEvents.on("error", (error) => {
      if (!verificationError) {
        verificationError = error;
      }
    });
    await queueEvents.waitUntilReady();
    console.log("[Queue] QueueEvents ready");

    queueEvents.on("progress", ({ jobId: eventJobId, data }) => {
      if (eventJobId !== jobId) {
        return;
      }
      if (typeof data !== "number" && typeof data !== "string") {
        verificationError = new Error("Unexpected diagnostic progress event data");
        return;
      }
      const progress = Number(data);
      if (!Number.isFinite(progress) || progress < 0 || progress > 100) {
        verificationError = new Error("Invalid diagnostic progress event data");
        return;
      }
      observedProgress.add(progress);
      if (progress > 0) {
        console.log(`[Queue] Progress: ${progress}%`);
      }
    });
    queueEvents.on("completed", ({ jobId: eventJobId }) => {
      if (eventJobId === jobId) {
        completedEventJobId = eventJobId;
      }
    });
    queueEvents.on("failed", ({ jobId: eventJobId, failedReason }) => {
      if (eventJobId === jobId) {
        verificationError = new Error(
          `Diagnostic worker processing failed: ${sanitizeText(failedReason)}`
        );
      }
    });

    stage = "job_submission";
    jobStartedAt = Date.now();
    const job = await addDiagnosticJob();
    jobId = job.id;
    console.log(`[Queue] Diagnostic job created: ${jobId}`);

    stage = "job_completion";
    try {
      result = await job.waitUntilFinished(queueEvents, completionWaitMs);
    } catch (eventWaitError) {
      stage = eventWaitError?.message?.includes("timed out")
        ? "job_completion_timeout"
        : "job_completion";
      const snapshot = await waitForTerminalJobState(queue, jobId, deadline);
      logJobSnapshot(snapshot.job, snapshot.state);

      if (snapshot.state === "completed") {
        result = snapshot.job.returnvalue;
        completedEventJobId = jobId;
      } else if (snapshot.state === "failed") {
        stage = "worker_processing";
        throw new Error(
          `Diagnostic worker failed: ${snapshot.job.failedReason || eventWaitError.message}`,
          { cause: eventWaitError }
        );
      } else if (Date.now() >= deadline) {
        stage = "job_completion_timeout";
        throw eventWaitError;
      } else if (verificationError) {
        stage = "progress_event";
        throw verificationError;
      } else {
        throw eventWaitError;
      }
    }

    if (verificationError) {
      stage = "progress_event";
      throw verificationError;
    }
    if (expectedProgress.some((progress) => !observedProgress.has(progress))) {
      stage = "progress_event";
      throw new Error("One or more diagnostic progress events were not observed");
    }
    if (completedEventJobId !== jobId) {
      stage = "job_completion";
      const snapshot = await waitForTerminalJobState(queue, jobId, deadline);
      if (snapshot.state !== "completed") {
        logJobSnapshot(snapshot.job, snapshot.state);
        stage = snapshot.state === "failed"
          ? "worker_processing"
          : "job_completion_timeout";
        throw new Error("Diagnostic job completion was not confirmed");
      }
      result = snapshot.job.returnvalue;
      completedEventJobId = jobId;
    }
    console.log("[Queue] Job completed successfully");

    stage = "result_validation";
    if (
      result?.success !== expectedResult.success ||
      result?.message !== expectedResult.message
    ) {
      throw new Error("Diagnostic job return value did not match the expected result");
    }
    console.log(`[Queue] Returned result: ${JSON.stringify(result)}`);
    console.log("[Queue] Result verified");
    console.log(
      `[Queue] Total processing time: ${((Date.now() - jobStartedAt) / 1000).toFixed(1)} seconds`
    );
    console.log("[SUCCESS] Redis and BullMQ verification passed");
  } catch (error) {
    verificationError = error;
    logDiagnosticError({ stage, error, jobId, startedAt });
    process.exitCode = 1;
  } finally {
    stage = "resource_cleanup";
    const cleanupErrors = [];
    if (queueEvents) {
      try {
        await queueEvents.close();
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    try {
      await closeDiagnosticQueue();
    } catch (error) {
      cleanupErrors.push(error);
    }
    try {
      await closeRedisConnections();
    } catch (error) {
      cleanupErrors.push(error);
    }
    if (cleanupErrors.length > 0) {
      for (const error of cleanupErrors) {
        logDiagnosticError({ stage, error, jobId, startedAt });
      }
      process.exitCode = 1;
    }
  }
};

run().catch((error) => {
  logDiagnosticError({
    stage: "verification_initialization",
    error,
    jobId: null,
    startedAt: Date.now()
  });
  process.exitCode = 1;
});
