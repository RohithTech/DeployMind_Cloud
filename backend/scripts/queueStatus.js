import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env"), quiet: true });

import {
    initializeRedis,
    getRedisStatus,
    getRedisProducerConnection,
    getQueueSettings,
    closeRedisConnections
} from "../config/redis.js";
import {
    PROJECT_PROCESSING_QUEUE_NAME,
    PRODUCTION_WORKER_HEARTBEAT_KEY,
    getProjectProcessingQueueCounts,
    closeProjectProcessingQueue
} from "../queues/analysis.queue.js";
import {
    DEPLOYMENT_QUEUE_NAME,
    DEPLOYMENT_WORKER_HEARTBEAT_KEY,
    getDeploymentQueueCounts,
    closeDeploymentQueue
} from "../queues/deployment.queue.js";
import { getProviderExecutionStatus } from "../services/deploymentProviderAdapter.js";
import { registerDeploymentAdapters } from "../services/providers/index.js";

const run = async () => {
    registerDeploymentAdapters();

    const settings = getQueueSettings();
    const providers = getProviderExecutionStatus();
    const initialStatus = getRedisStatus();

    const report = {
        queueEnabled: initialStatus.enabled,
        queuePrefix: settings.prefix,
        redisConnected: false,
        redisPolicy: "unverified",
        projectProcessingQueue: {
            name: PROJECT_PROCESSING_QUEUE_NAME,
            workerAvailable: false,
            counts: null
        },
        deploymentQueue: {
            name: DEPLOYMENT_QUEUE_NAME,
            workerAvailable: false,
            counts: null
        },
        providers: {
            renderReady: providers.render,
            cloudflareReady: providers.cloudflare,
            anyReady: providers.anyReady
        }
    };

    if (!initialStatus.enabled) {
        console.log(JSON.stringify({ status: "disabled", ...report }, null, 2));
        return;
    }

    try {
        const redisStatus = await initializeRedis();
        report.redisConnected = Boolean(redisStatus.connected);
        report.redisPolicy = redisStatus.policy || "unverified";

        if (!redisStatus.connected) {
            console.log(JSON.stringify({ status: "redis_unavailable", ...report }, null, 2));
            return;
        }

        const connection = getRedisProducerConnection();
        const [analysisHeartbeat, deploymentHeartbeat, analysisCounts, deploymentCounts] =
            await Promise.all([
                connection.get(PRODUCTION_WORKER_HEARTBEAT_KEY).catch(() => null),
                connection.get(DEPLOYMENT_WORKER_HEARTBEAT_KEY).catch(() => null),
                getProjectProcessingQueueCounts().catch(() => null),
                getDeploymentQueueCounts().catch(() => null)
            ]);

        report.projectProcessingQueue.workerAvailable = Boolean(analysisHeartbeat);
        report.projectProcessingQueue.counts = analysisCounts;
        report.deploymentQueue.workerAvailable = Boolean(deploymentHeartbeat);
        report.deploymentQueue.counts = deploymentCounts;

        const bothWorkersReady =
            report.projectProcessingQueue.workerAvailable &&
            report.deploymentQueue.workerAvailable;
        const overallStatus = bothWorkersReady
            ? report.providers.anyReady
                ? "healthy"
                : "degraded_no_provider_adapters"
            : !report.projectProcessingQueue.workerAvailable &&
                !report.deploymentQueue.workerAvailable
              ? "degraded_no_workers"
              : !report.projectProcessingQueue.workerAvailable
                ? "degraded_no_analysis_worker"
                : "degraded_no_deployment_worker";

        console.log(JSON.stringify({ status: overallStatus, ...report }, null, 2));
    } catch (error) {
        console.error(
            JSON.stringify(
                {
                    status: "error",
                    message: String(error?.message || "Queue status check failed."),
                    ...report
                },
                null,
                2
            )
        );
        process.exitCode = 1;
    } finally {
        await closeDeploymentQueue().catch(() => {});
        await closeProjectProcessingQueue().catch(() => {});
        await closeRedisConnections().catch(() => {});
    }
};

run();
