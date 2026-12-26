import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mongoose from "mongoose";
import { Worker, UnrecoverableError } from "bullmq";

import {
    getRedisWorkerConnection,
    getRedisHeartbeatConnection,
    getQueueSettings,
    closeRedisConnections
} from "../config/redis.js";
import {
    DEPLOYMENT_QUEUE_NAME,
    DEPLOYMENT_JOB_TYPES,
    DEPLOYMENT_WORKER_HEARTBEAT_KEY,
    DEPLOYMENT_QUEUE_DEFAULTS,
    buildDeploymentJobId
} from "../queues/deployment.queue.js";
import {
    Deployment,
    DEPLOYMENT_PROVIDERS,
    TERMINAL_DEPLOYMENT_STATUSES
} from "../models/deployment.model.js";
import { Project } from "../models/project.model.js";
import { ProjectVersion } from "../models/projectVersion.model.js";
import { evaluateProjectCompatibility } from "../services/rule-based/providerCompatibility.registry.js";
import {
    claimDeploymentExecution,
    renewDeploymentLease,
    isDeploymentCancellationRequested,
    updateDeploymentProgress,
    persistProviderIdentifiers,
    recordProviderStatus,
    markDeploymentLive,
    markDeploymentFailed,
    markDeploymentRecoveryRequired,
    finalizeDeploymentCancelled,
    releaseDeploymentLease
} from "../services/deploymentLifecycle.service.js";
import {
    appendDeploymentLog,
    DEPLOYMENT_LOG_STAGES
} from "../services/deploymentLog.service.js";
import { recordDeploymentError } from "../services/deploymentError.service.js";
import {
    getDeploymentProviderAdapter,
    ProviderAdapterNotImplementedError
} from "../services/deploymentProviderAdapter.js";
import { registerDeploymentAdapters } from "../services/providers/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env"), quiet: true });

if (String(process.env.QUEUE_ENABLED || "false").trim().toLowerCase() !== "true") {
    console.log("[DeploymentWorker] Queue processing is disabled");
    process.exit(0);
}

registerDeploymentAdapters();

const WORKER_ID = `deployment-worker-${process.pid}`;
const WORKER_STARTED_AT = new Date().toISOString();
const WORKER_RUNTIME_REVISION = "phase-11.13-atomic-provider-persistence";
const PROVIDER_PERSISTENCE_STRATEGY = "atomic-pipeline-ifNull-mergeObjects-literal";
const LEASE_HEARTBEAT_INTERVAL_MS = 60000;
const WORKER_HEARTBEAT_TTL_SECONDS = 90;
const WORKER_HEARTBEAT_INTERVAL_MS = 30000;
const POLL_INTERVAL_MS = 5000;
const TRANSIENT_BACKOFF_MS = 12000;
const MAX_DEPLOY_POLL_DURATION_MS = 15 * 60 * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Use an aggregation pipeline update so legacy documents with providers: null
// or providers.<provider>: null never trigger MongoDB PathNotViable (code 28).
// Values are wrapped with $literal so strings starting with '$' are never
// interpreted as field path expressions in aggregation updates.
const persistProjectProviderMetadata = async ({ projectId, provider, fields }) => {
    const providerKey = provider === "render" ? "render" : "cloudflare";
    const literalFields = Object.fromEntries(
        Object.entries(fields).map(([key, value]) => [key, { $literal: value ?? null }])
    );
    const result = await Project.updateOne(
        { _id: projectId },
        [
            {
                $set: {
                    providers: {
                        $mergeObjects: [
                            { $ifNull: ["$providers", {}] },
                            {
                                [providerKey]: {
                                    $mergeObjects: [
                                        { $ifNull: [`$providers.${providerKey}`, {}] },
                                        literalFields
                                    ]
                                }
                            }
                        ]
                    }
                }
            }
        ],
        { updatePipeline: true }
    );
    if (!result || result.matchedCount === 0) {
        const notFoundErr = new Error(
            `Project document not found while persisting ${providerKey} metadata.`
        );
        notFoundErr.code = "PROJECT_NOT_FOUND";
        throw notFoundErr;
    }
    return result;
};

const logWorker = (event, data = {}) => {
    console.log("[DeploymentWorker]", JSON.stringify({ event, workerId: WORKER_ID, ...data }));
};

const connectMongo = async () => {
    if (!process.env.MONGODB_URI) {
        throw new Error("MONGODB_URI is missing in .env");
    }
    await mongoose.connect(process.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 10000
    });
    await mongoose.connection.db.admin().ping();
    logWorker("mongodb_connected", { database: mongoose.connection.name });
};

const startLeaseHeartbeat = ({ deploymentId, executionId }) => {
    let inFlight = false;
    const timer = setInterval(() => {
        if (inFlight) return;
        inFlight = true;
        renewDeploymentLease({ deploymentId, executionId })
            .catch(() => {})
            .finally(() => {
                inFlight = false;
            });
    }, LEASE_HEARTBEAT_INTERVAL_MS);
    timer.unref();
    return () => clearInterval(timer);
};

const validateDeploymentContext = async ({ job, deploymentId }) => {
    if (job.name !== DEPLOYMENT_JOB_TYPES.DEPLOY_PROJECT) {
        throw new UnrecoverableError(
            `Unsupported job type '${job.name}' for deployment worker.`
        );
    }

    if (!/^[a-fA-F0-9]{24}$/.test(deploymentId)) {
        throw new UnrecoverableError("Invalid deploymentId in job payload.");
    }

    const expectedJobId = buildDeploymentJobId(deploymentId);
    if (job.id && String(job.id) !== expectedJobId) {
        throw new UnrecoverableError(
            `Job ID mismatch: expected '${expectedJobId}', received '${job.id}'.`
        );
    }

    const deployment = await Deployment.findById(deploymentId).lean();
    if (!deployment) {
        throw new UnrecoverableError(`Deployment not found: ${deploymentId}`);
    }

    if (TERMINAL_DEPLOYMENT_STATUSES.includes(deployment.status)) {
        return { skip: true, reason: `already_terminal:${deployment.status}`, deployment };
    }

    if (deployment.cancellationRequestedAt) {
        return { skip: true, reason: "cancellation_requested", deployment };
    }

    if (!DEPLOYMENT_PROVIDERS.includes(deployment.provider)) {
        throw new UnrecoverableError(`Unsupported provider '${deployment.provider}'.`);
    }

    const project = await Project.findById(deployment.projectId).lean();
    if (!project || project.status === "deleted") {
        throw new UnrecoverableError("Associated project not found or deleted.");
    }

    if (String(project.userId) !== String(deployment.userId)) {
        throw new UnrecoverableError("Deployment ownership mismatch.");
    }

    if (project.status !== "active") {
        throw new UnrecoverableError(`Project is not deployable (status: ${project.status}).`);
    }

    if (!deployment.commitSha || !String(deployment.commitSha).trim()) {
        throw new UnrecoverableError("Deployment record is missing source commitSha.");
    }

    let selectedVersion = null;
    if (deployment.versionId) {
        const history = await ProjectVersion.findOne(
            { projectId: project._id },
            { userId: 1, versions: 1 }
        ).lean();
        if (history?.userId && String(history.userId) !== String(deployment.userId)) {
            throw new UnrecoverableError("ProjectVersion ownership mismatch.");
        }
        selectedVersion = Array.isArray(history?.versions)
            ? history.versions.find((v) => String(v._id) === String(deployment.versionId)) || null
            : null;
        if (!selectedVersion) {
            throw new UnrecoverableError("Selected ProjectVersion not found.");
        }
        if (selectedVersion.commitSha !== deployment.commitSha) {
            throw new UnrecoverableError("Deployment commitSha does not match selected ProjectVersion.");
        }
    }

    const snapshot = deployment.buildConfigSnapshot;
    if (!snapshot || !snapshot.detectedFramework) {
        throw new UnrecoverableError("Validated buildConfigSnapshot or detectedFramework is missing.");
    }

    const compat = evaluateProjectCompatibility({
        framework: snapshot.detectedFramework,
        projectType: snapshot.projectType
    });
    const entry = compat?.providerCompatibility?.[deployment.provider];
    if (!entry?.supported || entry.adapterImplemented === false) {
        throw new UnrecoverableError(
            entry?.reason ||
                `Provider '${deployment.provider}' does not support '${snapshot.detectedFramework}'.`
        );
    }

    return {
        skip: false,
        expectedJobId,
        deployment,
        project,
        selectedVersion
    };
};

const handleDeployProjectJob = async (job) => {
    const deploymentId =
        job.data && typeof job.data.deploymentId === "string"
            ? job.data.deploymentId.trim()
            : "";

    logWorker("job_received", { jobId: job.id, jobName: job.name, deploymentId });
    await job.updateProgress(5);

    const validation = await validateDeploymentContext({ job, deploymentId });
    if (validation.skip) {
        if (validation.reason === "cancellation_requested") {
            await finalizeDeploymentCancelled({ deploymentId });
        }
        logWorker("job_skipped", { jobId: job.id, deploymentId, reason: validation.reason });
        return {
            success: true,
            skipped: true,
            deploymentId,
            reason: validation.reason
        };
    }

    const { expectedJobId, deployment, project } = validation;

    const claim = await claimDeploymentExecution({
        deploymentId,
        expectedJobId,
        workerId: WORKER_ID
    });

    if (!claim.claimed) {
        logWorker("job_claim_skipped", { jobId: job.id, deploymentId, reason: claim.reason });
        return {
            success: true,
            skipped: true,
            deploymentId,
            reason: claim.reason
        };
    }

    const executionId = claim.executionId;
    logWorker("job_claimed", { jobId: job.id, deploymentId, executionId });

    const stopLeaseHeartbeat = startLeaseHeartbeat({ deploymentId, executionId });
    let externalRequestStarted = Boolean(deployment.providerServiceId || deployment.providerDeploymentId);
    let activeProviderServiceId = deployment.providerServiceId || null;
    let activeProviderDeploymentId = deployment.providerDeploymentId || null;
    let activeServiceName = project?.providers?.render?.serviceName || null;

    try {
        await appendDeploymentLog({
            deploymentId,
            projectId: project._id,
            userId: deployment.userId,
            provider: deployment.provider,
            stage: DEPLOYMENT_LOG_STAGES.WORKER_STARTED,
            message: "Deployment worker claimed execution."
        });

        await job.updateProgress(10);
        const updated = await updateDeploymentProgress({
            deploymentId,
            executionId,
            status: "preparing",
            processingStage: "configuration_validated",
            progress: 15
        });

        if (!updated) {
            throw new Error("Deployment execution lease lost during preparation.");
        }

        await appendDeploymentLog({
            deploymentId,
            projectId: project._id,
            userId: deployment.userId,
            provider: deployment.provider,
            stage: DEPLOYMENT_LOG_STAGES.CONFIG_VALIDATED,
            message: `Validated ${deployment.buildConfigSnapshot.detectedFramework} configuration for ${deployment.provider}.`
        });

        const cancelledBeforeStart = await isDeploymentCancellationRequested({ deploymentId });
        if (cancelledBeforeStart) {
            await finalizeDeploymentCancelled({ deploymentId, executionId });
            return { success: true, cancelled: true, deploymentId };
        }

        const adapter = getDeploymentProviderAdapter(deployment.provider);
        if (!adapter) {
            throw new ProviderAdapterNotImplementedError(deployment.provider);
        }

        // 1. Validate provider-specific configuration
        const config = adapter.validateConfig({ project, deployment });
        activeServiceName = config.serviceName || activeServiceName;

        // 2. Prepare or reuse provider service
        await updateDeploymentProgress({
            deploymentId,
            executionId,
            status: "preparing",
            processingStage: "provider_preparation",
            progress: 25
        });
        externalRequestStarted = true;
        const prepared = await adapter.prepareService({ project, deployment, config });
        activeProviderServiceId = prepared.serviceId;
        activeServiceName = prepared.serviceName || activeServiceName;

        await persistProviderIdentifiers({
            deploymentId,
            executionId,
            providerServiceId: activeProviderServiceId
        });

        await appendDeploymentLog({
            deploymentId,
            projectId: project._id,
            userId: deployment.userId,
            provider: deployment.provider,
            stage: DEPLOYMENT_LOG_STAGES.PROVIDER_PREPARATION,
            message: prepared.reused
                ? `Reusing existing ${deployment.provider} service (${activeProviderServiceId}).`
                : `Created ${deployment.provider} service (${activeProviderServiceId}).`
        });

        // Persist linked provider service/project metadata on project early (liveUrl only after live confirmation)
        if (deployment.provider === "render") {
            await persistProjectProviderMetadata({
                projectId: project._id,
                provider: "render",
                fields: {
                    serviceId: activeProviderServiceId,
                    serviceName: activeServiceName
                }
            });
        } else if (deployment.provider === "cloudflare") {
            await persistProjectProviderMetadata({
                projectId: project._id,
                provider: "cloudflare",
                fields: {
                    projectId: prepared.providerProjectId || activeProviderServiceId,
                    projectName: activeServiceName
                }
            });
        }

        // 3. Start or reconcile deployment targeting requested commitSha
        await job.updateProgress(35);
        await updateDeploymentProgress({
            deploymentId,
            executionId,
            status: "deploying",
            processingStage: "provider_deployment_requested",
            progress: 35
        });

        const started = await adapter.startDeployment({
            serviceId: activeProviderServiceId,
            deployment,
            config,
            preparedService: prepared
        });
        activeProviderDeploymentId = started.deployId;
        let activeBuildId = started.buildId || null;

        await persistProviderIdentifiers({
            deploymentId,
            executionId,
            providerServiceId: activeProviderServiceId,
            providerDeploymentId: activeProviderDeploymentId
        });
        await recordProviderStatus({
            deploymentId,
            executionId,
            providerStatus: started.rawStatus || "created",
            internalStatus: "deploying",
            processingStage: "provider_deployment_requested",
            progress: 40
        });

        await appendDeploymentLog({
            deploymentId,
            projectId: project._id,
            userId: deployment.userId,
            provider: deployment.provider,
            stage: DEPLOYMENT_LOG_STAGES.PROVIDER_DEPLOYMENT_REQUESTED,
            message: started.reused
                ? `Tracking existing ${deployment.provider} deployment (${activeProviderDeploymentId}).`
                : `Triggered ${deployment.provider} deployment (${activeProviderDeploymentId}).`
        });

        // 4. Bounded provider status + log polling loop
        const pollStartedAt = Date.now();
        let lastRawStatus = started.rawStatus || null;
        let lastLogStartTime = null;
        const seenLogKeys = new Set();

        while (Date.now() - pollStartedAt <= MAX_DEPLOY_POLL_DURATION_MS) {
            const cancelled = await isDeploymentCancellationRequested({ deploymentId });
            if (cancelled) {
                await finalizeDeploymentCancelled({ deploymentId, executionId });
                return { success: true, cancelled: true, deploymentId };
            }

            let statusInfo;
            try {
                statusInfo = await adapter.getDeploymentStatus({
                    serviceId: activeProviderServiceId,
                    deployId: activeProviderDeploymentId
                });
            } catch (pollErr) {
                const classified = adapter.classifyError(pollErr);
                if (classified.retryable || classified.uncertainExternalOutcome) {
                    await sleep(TRANSIENT_BACKOFF_MS);
                    continue;
                }
                throw pollErr;
            }

            if (statusInfo.buildId) {
                activeBuildId = statusInfo.buildId;
            }

            const mappedInternal = adapter.normalizeStatus(statusInfo.rawStatus);
            const progressVal =
                mappedInternal === "building"
                    ? 60
                    : mappedInternal === "deploying"
                      ? 75
                      : mappedInternal === "live"
                        ? 100
                        : 45;

            if (statusInfo.rawStatus !== lastRawStatus) {
                lastRawStatus = statusInfo.rawStatus;
                if (mappedInternal !== "live" && mappedInternal !== "failed" && mappedInternal !== "cancelled") {
                    await recordProviderStatus({
                        deploymentId,
                        executionId,
                        providerStatus: statusInfo.rawStatus,
                        internalStatus: mappedInternal,
                        processingStage: mappedInternal === "building" ? "build_started" : "provider_status_changed",
                        progress: progressVal
                    });
                    await job.updateProgress(progressVal);
                }
                await appendDeploymentLog({
                    deploymentId,
                    projectId: project._id,
                    userId: deployment.userId,
                    provider: deployment.provider,
                    stage:
                        mappedInternal === "building"
                            ? DEPLOYMENT_LOG_STAGES.BUILD_STARTED
                            : DEPLOYMENT_LOG_STAGES.PROVIDER_STATUS_CHANGED,
                    message: `${deployment.provider} status: ${statusInfo.rawStatus}`
                });
            }

            // Live-first finalization (Phase 11.4 / 11.3A perf optimization):
            // Prioritize provider-confirmed live status & required DB persistence
            // BEFORE optional provider build log fetching (avoids ~15s timeout delay).
            if (mappedInternal === "live") {
                const liveUrl = await adapter.resolveLiveUrl({
                    serviceId: activeProviderServiceId
                });
                await markDeploymentLive({
                    deploymentId,
                    executionId,
                    providerConfirmed: true,
                    providerStatus: statusInfo.rawStatus,
                    liveUrl
                });
                if (deployment.provider === "render") {
                    await persistProjectProviderMetadata({
                        projectId: project._id,
                        provider: "render",
                        fields: {
                            serviceId: activeProviderServiceId,
                            serviceName: activeServiceName,
                            liveUrl
                        }
                    });
                } else if (deployment.provider === "cloudflare") {
                    await persistProjectProviderMetadata({
                        projectId: project._id,
                        provider: "cloudflare",
                        fields: {
                            projectId: prepared.providerProjectId || activeProviderServiceId,
                            projectName: activeServiceName,
                            liveUrl
                        }
                    });
                }
                await appendDeploymentLog({
                    deploymentId,
                    projectId: project._id,
                    userId: deployment.userId,
                    provider: deployment.provider,
                    stage: DEPLOYMENT_LOG_STAGES.COMPLETED,
                    message: liveUrl
                        ? `Deployment confirmed live at ${liveUrl}`
                        : "Deployment confirmed live by provider."
                });
                await job.updateProgress(100);

                // Best-effort bounded final log sync after live confirmation
                try {
                    const finalLogPage = await adapter.getDeploymentLogs({
                        serviceId: activeProviderServiceId,
                        deployId: activeProviderDeploymentId,
                        buildId: activeBuildId,
                        startTime: lastLogStartTime
                    });
                    for (const entry of (finalLogPage.logs || []).slice(0, 100)) {
                        const key = `${entry.timestamp?.toISOString?.() || ""}|${entry.message}`;
                        if (seenLogKeys.has(key) || seenLogKeys.size >= 500) continue;
                        seenLogKeys.add(key);
                        await appendDeploymentLog({
                            deploymentId,
                            projectId: project._id,
                            userId: deployment.userId,
                            provider: deployment.provider,
                            level: entry.level,
                            stage: "provider_build",
                            message: entry.message,
                            timestamp: entry.timestamp
                        });
                    }
                } catch {
                    // Non-fatal: deployment is already confirmed live and persisted
                }

                logWorker("job_live", {
                    jobId: job.id,
                    deploymentId,
                    executionId,
                    providerServiceId: activeProviderServiceId,
                    providerDeploymentId: activeProviderDeploymentId
                });
                return {
                    success: true,
                    deploymentId,
                    status: "live",
                    providerServiceId: activeProviderServiceId,
                    providerDeploymentId: activeProviderDeploymentId,
                    liveUrl
                };
            }

            if (mappedInternal === "failed") {
                const failErr = new Error(
                    `${deployment.provider} deployment ended with status '${statusInfo.rawStatus}'.`
                );
                failErr.code =
                    String(statusInfo.rawStatus).includes("build")
                        ? "BUILD_FAILURE"
                        : "PROVIDER_DEPLOYMENT_FAILED";
                throw failErr;
            }

            if (mappedInternal === "cancelled") {
                await finalizeDeploymentCancelled({ deploymentId, executionId });
                return { success: true, cancelled: true, deploymentId };
            }

            // Best-effort incremental provider build log sync during non-terminal polling
            try {
                const logPage = await adapter.getDeploymentLogs({
                    serviceId: activeProviderServiceId,
                    deployId: activeProviderDeploymentId,
                    buildId: activeBuildId,
                    startTime: lastLogStartTime
                });
                for (const entry of logPage.logs || []) {
                    const key = `${entry.timestamp?.toISOString?.() || ""}|${entry.message}`;
                    if (seenLogKeys.has(key) || seenLogKeys.size >= 500) continue;
                    seenLogKeys.add(key);
                    await appendDeploymentLog({
                        deploymentId,
                        projectId: project._id,
                        userId: deployment.userId,
                        provider: deployment.provider,
                        level: entry.level,
                        stage: "provider_build",
                        message: entry.message,
                        timestamp: entry.timestamp
                    });
                }
                if (logPage.nextStartTime) {
                    lastLogStartTime = logPage.nextStartTime;
                }
            } catch {
                // Non-fatal: continue polling deployment status
            }

            await sleep(POLL_INTERVAL_MS);
        }

        const timeoutErr = new Error(
            `Deployment monitoring timed out after ${Math.round(MAX_DEPLOY_POLL_DURATION_MS / 60000)} minutes.`
        );
        timeoutErr.code = "DEPLOYMENT_TIMEOUT";
        throw timeoutErr;
    } catch (error) {
        const isMongoPersistenceError =
            error?.name === "MongoServerError" ||
            error?.name === "MongoWriteConcernError" ||
            error?.name === "MongoNetworkError" ||
            error?.name === "MongooseError" ||
            typeof error?.code === "number" ||
            /PathNotViable|Cannot create field|E11000 duplicate key/i.test(String(error?.message || ""));

        let classified;
        if (isMongoPersistenceError) {
            logWorker("persistence_error", {
                jobId: job.id,
                deploymentId,
                executionId,
                errorName: error?.name || "Error",
                errorCode: error?.code ?? null,
                reason: String(error?.message || "Database persistence failed.").slice(0, 300)
            });
            classified = {
                errorCode: "DATABASE_PERSISTENCE_ERROR",
                message:
                    "We couldn't save your deployment configuration. Please try again after the deployment status has been checked.",
                retryable: false,
                uncertainExternalOutcome: externalRequestStarted
            };
        } else {
            const adapter = getDeploymentProviderAdapter(deployment.provider);
            classified =
                adapter && !(error instanceof ProviderAdapterNotImplementedError)
                    ? adapter.classifyError(error)
                    : {
                          errorCode: error?.code || "WORKER_EXECUTION_ERROR",
                          message: String(error?.message || "Deployment worker execution failed."),
                          retryable: Boolean(error?.retryable),
                          uncertainExternalOutcome: false
                      };
        }

        const errorCode = classified.errorCode;
        const message = classified.message;

        const isUncertainExternal =
            !(error instanceof ProviderAdapterNotImplementedError) &&
            (classified.uncertainExternalOutcome ||
                (externalRequestStarted && errorCode === "DEPLOYMENT_TIMEOUT"));

        if (isUncertainExternal) {
            await markDeploymentRecoveryRequired({
                deploymentId,
                executionId,
                errorCode,
                reason: message,
                processingStage: "recovery_required"
            });
            await appendDeploymentLog({
                deploymentId,
                projectId: project._id,
                userId: deployment.userId,
                provider: deployment.provider,
                level: "warn",
                stage: DEPLOYMENT_LOG_STAGES.RECOVERY_REQUIRED,
                message: `Recovery required: ${message}`
            });
        } else {
            await markDeploymentFailed({
                deploymentId,
                executionId,
                errorCode,
                message,
                processingStage: "failed"
            });
            await appendDeploymentLog({
                deploymentId,
                projectId: project._id,
                userId: deployment.userId,
                provider: deployment.provider,
                level: "error",
                stage: DEPLOYMENT_LOG_STAGES.FAILED,
                message
            });
        }

        await recordDeploymentError({
            deploymentId,
            projectId: project._id,
            userId: deployment.userId,
            provider: deployment.provider,
            errorCode,
            stage: isUncertainExternal ? "recovery_required" : "worker_execution",
            message,
            retryable: Boolean(classified.retryable)
        });

        logWorker("job_failed", {
            jobId: job.id,
            deploymentId,
            executionId,
            errorCode,
            recoveryRequired: isUncertainExternal
        });

        throw new UnrecoverableError(message);
    } finally {
        stopLeaseHeartbeat();
        await releaseDeploymentLease({ deploymentId, executionId }).catch(() => {});
    }
};

const startWorker = async () => {
    console.log(`[DeploymentWorker] Worker started`);
    console.log(`[DeploymentWorker] Process ID: ${process.pid}`);
    console.log(`[DeploymentWorker] Started at: ${WORKER_STARTED_AT}`);
    console.log(`[DeploymentWorker] Runtime revision: ${WORKER_RUNTIME_REVISION}`);
    console.log(`[DeploymentWorker] Provider persistence strategy: ${PROVIDER_PERSISTENCE_STRATEGY}`);
    logWorker("worker_initializing", {
        pid: process.pid,
        startedAt: WORKER_STARTED_AT,
        runtimeRevision: WORKER_RUNTIME_REVISION,
        persistenceStrategy: PROVIDER_PERSISTENCE_STRATEGY
    });
    await connectMongo();

    const settings = getQueueSettings();
    const workerConnection = getRedisWorkerConnection();
    const heartbeatConnection = getRedisHeartbeatConnection();
    let shuttingDown = false;
    let heartbeatTimer = null;

    const worker = new Worker(
        DEPLOYMENT_QUEUE_NAME,
        async (job) => handleDeployProjectJob(job),
        {
            connection: workerConnection,
            prefix: settings.prefix,
            concurrency: DEPLOYMENT_QUEUE_DEFAULTS.workerConcurrency
        }
    );

    worker.on("ready", async () => {
        try {
            await heartbeatConnection.set(
                DEPLOYMENT_WORKER_HEARTBEAT_KEY,
                "ready",
                "EX",
                WORKER_HEARTBEAT_TTL_SECONDS
            );
        } catch {
            logWorker("heartbeat_error");
        }
        heartbeatTimer = setInterval(() => {
            heartbeatConnection
                .set(
                    DEPLOYMENT_WORKER_HEARTBEAT_KEY,
                    "ready",
                    "EX",
                    WORKER_HEARTBEAT_TTL_SECONDS
                )
                .catch(() => {});
        }, WORKER_HEARTBEAT_INTERVAL_MS);
        heartbeatTimer.unref();
        logWorker("worker_ready", {
            queue: DEPLOYMENT_QUEUE_NAME,
            concurrency: DEPLOYMENT_QUEUE_DEFAULTS.workerConcurrency
        });
    });

    worker.on("active", (job) => {
        logWorker("job_active", { jobId: job?.id, jobName: job?.name });
    });

    worker.on("completed", (job) => {
        logWorker("job_completed", { jobId: job?.id, jobName: job?.name });
    });

    worker.on("failed", (job, error) => {
        logWorker("job_event_failed", {
            jobId: job?.id,
            jobName: job?.name,
            message: String(error?.message || "Unknown error").slice(0, 300)
        });
    });

    worker.on("stalled", (jobId) => {
        logWorker("job_stalled", { jobId });
    });

    let lastWorkerErrorLogAt = 0;
    worker.on("error", (error) => {
        const now = Date.now();
        if (now - lastWorkerErrorLogAt >= 30000) {
            lastWorkerErrorLogAt = now;
            logWorker("worker_error", {
                code: error?.code || null,
                message: String(error?.message || "Unknown worker error").slice(0, 300)
            });
        }
    });

    const shutdown = async (signal) => {
        if (shuttingDown) return;
        shuttingDown = true;
        if (heartbeatTimer) {
            clearInterval(heartbeatTimer);
        }
        logWorker("worker_shutdown_start", { signal });
        await heartbeatConnection.del(DEPLOYMENT_WORKER_HEARTBEAT_KEY).catch(() => {});
        await worker.close().catch(() => {});
        await closeRedisConnections().catch(() => {});
        await mongoose.disconnect().catch(() => {});
        logWorker("worker_shutdown_complete", { signal });
    };

    process.once("SIGINT", () => shutdown("SIGINT").then(() => process.exit(0)));
    process.once("SIGTERM", () => shutdown("SIGTERM").then(() => process.exit(0)));
};

startWorker().catch((error) => {
    console.error(
        `[DeploymentWorker] Startup failed: ${error?.message || "Unknown error"}`
    );
    process.exit(1);
});
