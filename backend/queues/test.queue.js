import { randomUUID } from "node:crypto";
import { Queue } from "bullmq";
import {
  getRedisProducerConnection,
  getQueueSettings
} from "../config/redis.js";

export const DIAGNOSTIC_QUEUE_NAME = "deploymind-diagnostic";
export const DIAGNOSTIC_QUEUE_PREFIX = "deploymind-diagnostic";
export const DIAGNOSTIC_WORKER_HEARTBEAT_KEY =
  "deploymind-diagnostic:worker:heartbeat";

let diagnosticQueue = null;

export const createDiagnosticQueue = () => {
  if (diagnosticQueue) {
    return diagnosticQueue;
  }

  const settings = getQueueSettings();
  diagnosticQueue = new Queue(DIAGNOSTIC_QUEUE_NAME, {
    connection: getRedisProducerConnection(),
    prefix: DIAGNOSTIC_QUEUE_PREFIX,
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

  return diagnosticQueue;
};

export const closeDiagnosticQueue = async () => {
  if (!diagnosticQueue) {
    return;
  }
  await diagnosticQueue.close();
  diagnosticQueue = null;
};

export const addDiagnosticJob = async (payload = {
  message: "DeployMind Redis and BullMQ verification"
}) => {
  const queue = createDiagnosticQueue();
  const jobId = `diagnostic-${randomUUID()}`;
  return queue.add("diagnostic", payload, { jobId });
};
