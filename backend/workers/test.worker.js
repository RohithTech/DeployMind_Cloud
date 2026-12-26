import { Worker } from "bullmq";

import {
  getRedisWorkerConnection,
  getRedisHeartbeatConnection,
  getQueueSettings,
  closeRedisConnections
} from "../config/redis.js";
import {
  DIAGNOSTIC_QUEUE_NAME,
  DIAGNOSTIC_QUEUE_PREFIX,
  DIAGNOSTIC_WORKER_HEARTBEAT_KEY
} from "../queues/test.queue.js";

if (String(process.env.QUEUE_ENABLED || "false").trim().toLowerCase() !== "true") {
  console.log("[Worker] Queue processing is disabled");
  process.exit(0);
}

console.log("[Worker] Connecting to Redis...");

const settings = getQueueSettings();
const workerConnection = getRedisWorkerConnection();
const heartbeatConnection = getRedisHeartbeatConnection();
let heartbeatTimer = null;
let shuttingDown = false;

const worker = new Worker(
  DIAGNOSTIC_QUEUE_NAME,
  async (job) => {
    console.log(`[Worker] Job received: ${job.id}`);
    await job.updateProgress(0);
    const stages = [25, 50, 75, 100];

    for (const stage of stages) {
      await new Promise((resolve) => setTimeout(resolve, 1250));
      await job.updateProgress(stage);
      console.log(`[Worker] Progress: ${stage}%`);
    }

    console.log("[Worker] Job completed successfully");
    return {
      success: true,
      message: "BullMQ worker processed the job successfully"
    };
  },
  {
    connection: workerConnection,
    prefix: DIAGNOSTIC_QUEUE_PREFIX,
    concurrency: settings.concurrency
  }
);

let workerErrorLogged = false;
worker.on("error", (error) => {
  if (!workerErrorLogged) {
    workerErrorLogged = true;
    console.error(
      `[Worker] Error: ${error?.name || "Error"}${error?.code ? ` (${error.code})` : ""}`
    );
  }
});

worker.on("ready", async () => {
  try {
    await heartbeatConnection.set(DIAGNOSTIC_WORKER_HEARTBEAT_KEY, "ready", "EX", 30);
    console.log("[Worker] Redis connected");
    console.log("[Worker] Diagnostic worker ready");
  } catch {
    console.error("[Worker] Redis connected, but heartbeat registration failed");
  }

  heartbeatTimer = setInterval(() => {
    heartbeatConnection
      .set(DIAGNOSTIC_WORKER_HEARTBEAT_KEY, "ready", "EX", 30)
      .catch(() => {
        if (!workerErrorLogged) {
          workerErrorLogged = true;
          console.error("[Worker] Diagnostic worker heartbeat failed");
        }
      });
  }, 10000);
  heartbeatTimer.unref();
});

const shutdown = async (signal) => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
  }
  const shutdownErrors = [];
  try {
    await heartbeatConnection.del(DIAGNOSTIC_WORKER_HEARTBEAT_KEY);
  } catch (error) {
    shutdownErrors.push(error);
  }
  try {
    await worker.close();
  } catch (error) {
    shutdownErrors.push(error);
  }
  try {
    await closeRedisConnections();
  } catch (error) {
    shutdownErrors.push(error);
  }
  if (shutdownErrors.length > 0) {
    console.error(
      `[Worker] Shutdown failed: ${shutdownErrors[0].name || "Error"}`
    );
    process.exitCode = 1;
  } else {
    console.log(`[Worker] Shutdown complete (${signal})`);
  }
};

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
