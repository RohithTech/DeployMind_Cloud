import crypto from "node:crypto";
import mongoose from "mongoose";

import { Project } from "../models/project.model.js";
import { ProjectVersion } from "../models/projectVersion.model.js";
import {
    Deployment,
    DEPLOYMENT_PROVIDERS,
    ACTIVE_DEPLOYMENT_STATUSES
} from "../models/deployment.model.js";
import { evaluateProjectCompatibility } from "./rule-based/providerCompatibility.registry.js";
import {
    addDeploymentJob,
    buildDeploymentJobId,
    getDeploymentJob
} from "../queues/deployment.queue.js";
import { getRedisStatus } from "../config/redis.js";
import { ValidationError } from "../utils/fileValidator.js";

const toObjectIdIfValid = (id) => {
    if (id instanceof mongoose.Types.ObjectId) {
        return id;
    }
    if (typeof id === "string" && mongoose.isValidObjectId(id)) {
        return new mongoose.Types.ObjectId(id);
    }
    return null;
};

const isSameUser = (ownerId, userId) => {
    if (!ownerId || !userId) return false;
    if (typeof ownerId.equals === "function") return ownerId.equals(userId);
    return String(ownerId) === String(userId);
};

const buildTrustedBuildConfigSnapshot = (project, selectedVersion) => {
    const sourceCfg = selectedVersion?.buildConfig || project.buildConfig || {};
    return {
        detectedFramework:
            selectedVersion?.detectedFramework || project.detectedFramework || null,
        projectType:
            selectedVersion?.projectType || project.projectType || null,
        language:
            selectedVersion?.language || project.language || null,
        buildCommand: sourceCfg.buildCommand ?? null,
        installCommand: sourceCfg.installCommand ?? null,
        startCommand: sourceCfg.startCommand ?? null,
        outputDir: sourceCfg.outputDir ?? null,
        rootDirectory: sourceCfg.rootDirectory ?? null,
        packageManager: sourceCfg.packageManager ?? null,
        runtimeVersion: sourceCfg.runtimeVersion ?? null
    };
};

const formatMinimalDeploymentResponse = (deployment) => ({
    deploymentId: String(deployment._id),
    projectId: String(deployment.projectId),
    versionId: deployment.versionId ? String(deployment.versionId) : null,
    versionNumber: deployment.versionNumber ?? null,
    provider: deployment.provider,
    commitSha: deployment.commitSha || null,
    status: deployment.status,
    queueState: deployment.queueState || "none",
    jobId: deployment.jobId || null,
    operationId: deployment.operationId || null,
    progress: deployment.progress || 0,
    processingStage: deployment.processingStage || null,
    queuedAt: deployment.queuedAt || null,
    createdAt: deployment.createdAt || null
});

const resolveSelectedProjectVersion = async ({ project, versionId = null }) => {
    const history = await ProjectVersion.findOne(
        { projectId: project._id },
        { userId: 1, versions: 1 }
    ).lean();

    if (history?.userId && !isSameUser(history.userId, project.userId)) {
        throw new ValidationError(
            "Project version history ownership mismatch.",
            403,
            "PROJECT_VERSION_OWNERSHIP_MISMATCH"
        );
    }

    const versions = Array.isArray(history?.versions) ? history.versions : [];
    if (versionId) {
        const targetId = String(versionId).trim();
        const match = versions.find((v) => String(v._id) === targetId);
        if (!match) {
            throw new ValidationError(
                "Selected project version was not found for this project.",
                404,
                "PROJECT_VERSION_NOT_FOUND"
            );
        }
        return match;
    }

    if (project.latestVersionId) {
        const latestMatch = versions.find(
            (v) => String(v._id) === String(project.latestVersionId)
        );
        if (latestMatch) {
            return latestMatch;
        }
    }

    return versions.length > 0 ? versions[versions.length - 1] : null;
};

const validateTrustedBuildReadiness = ({ project, provider, snapshot }) => {
    const framework = snapshot.detectedFramework;
    if (!framework || !String(framework).trim()) {
        throw new ValidationError(
            "Project framework metadata is missing. Re-analyze or reconcile the project before deploying.",
            400,
            "MISSING_FRAMEWORK_METADATA"
        );
    }

    const compat = evaluateProjectCompatibility({
        framework,
        projectType: snapshot.projectType
    });
    const providerEntry = compat?.providerCompatibility?.[provider];
    if (!providerEntry?.supported || providerEntry.adapterImplemented === false) {
        throw new ValidationError(
            providerEntry?.reason ||
                `Provider '${provider}' does not support framework '${framework}'.`,
            400,
            "UNSUPPORTED_PROVIDER_FRAMEWORK"
        );
    }

    const isStaticHtml = framework === "HTML/CSS/JS";
    if (!isStaticHtml) {
        const hasBuildCmd =
            typeof snapshot.buildCommand === "string" &&
            snapshot.buildCommand.trim().length > 0 &&
            !/^none(?:\s+required)?$/i.test(snapshot.buildCommand.trim());
        if (!hasBuildCmd) {
            throw new ValidationError(
                "A validated buildCommand is required before deploying this framework.",
                400,
                "MISSING_BUILD_CONFIGURATION"
            );
        }
    }

    const effectiveOutputDir =
        typeof snapshot.outputDir === "string" && snapshot.outputDir.trim()
            ? snapshot.outputDir.trim()
            : isStaticHtml
              ? "."
              : "";
    if (!effectiveOutputDir) {
        throw new ValidationError(
            "A validated outputDir is required before deploying this project.",
            400,
            "MISSING_OUTPUT_DIR"
        );
    }
    if (provider === "cloudflare" && !isStaticHtml && effectiveOutputDir === ".") {
        throw new ValidationError(
            "Cloudflare Pages requires a non-root outputDir for this framework.",
            400,
            "INVALID_OUTPUT_DIR"
        );
    }

    if (provider === "cloudflare" && !project.github?.owner) {
        throw new ValidationError(
            "Cloudflare Pages requires github.owner metadata on the project record.",
            400,
            "MISSING_GITHUB_METADATA"
        );
    }
};

export const reserveAndEnqueueDeployment = async ({
    projectId,
    userId,
    role = "client",
    provider,
    versionId = null,
    operationId = null
}) => {
    const projectOid = toObjectIdIfValid(projectId);
    const userOid = toObjectIdIfValid(userId);
    if (!projectOid) {
        throw new ValidationError("Invalid project ID.", 400, "INVALID_PROJECT_ID");
    }
    if (!userOid) {
        throw new ValidationError(
            "Valid authenticated user ID is required.",
            401,
            "AUTHENTICATION_REQUIRED"
        );
    }

    const normalizedProvider = String(provider || "").trim().toLowerCase();
    if (!DEPLOYMENT_PROVIDERS.includes(normalizedProvider)) {
        throw new ValidationError(
            `Unsupported provider. Allowed values: ${DEPLOYMENT_PROVIDERS.join(", ")}.`,
            400,
            "UNSUPPORTED_PROVIDER"
        );
    }

    // 1. Load existing Project from MongoDB (never trust client-supplied metadata)
    const project = await Project.findById(projectOid).lean();
    if (!project || project.status === "deleted") {
        throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
    }

    // 2. Validate ownership
    if (role !== "admin" && !isSameUser(project.userId, userOid)) {
        throw new ValidationError(
            "You do not have permission to deploy this project.",
            403,
            "PROJECT_ACCESS_DENIED"
        );
    }

    if (project.status !== "active") {
        throw new ValidationError(
            `Project status '${project.status}' is not eligible for deployment.`,
            409,
            "PROJECT_NOT_DEPLOYABLE"
        );
    }

    if (
        !project.github?.repositoryId ||
        !project.github?.name ||
        !project.github?.repositoryUrl
    ) {
        throw new ValidationError(
            "GitHub repository metadata is incomplete on this project.",
            400,
            "MISSING_GITHUB_METADATA"
        );
    }

    // 3. Validate selected ProjectVersion and commit SHA
    const selectedVersion = await resolveSelectedProjectVersion({
        project,
        versionId
    });
    if (versionId && (!selectedVersion?.commitSha || !String(selectedVersion.commitSha).trim())) {
        throw new ValidationError(
            "Selected project version is missing a verified commit SHA.",
            400,
            "MISSING_COMMIT_SHA"
        );
    }
    const commitSha =
        selectedVersion?.commitSha || project.github?.lastCommitSha || null;
    if (!commitSha || !String(commitSha).trim()) {
        throw new ValidationError(
            "A verified source commit SHA is required before deploying.",
            400,
            "MISSING_COMMIT_SHA"
        );
    }

    // 4. Validate trusted build configuration snapshot & provider compatibility
    const buildConfigSnapshot = buildTrustedBuildConfigSnapshot(
        project,
        selectedVersion
    );
    validateTrustedBuildReadiness({
        project,
        provider: normalizedProvider,
        snapshot: buildConfigSnapshot
    });

    // 5. Reject duplicate active deployments for the same project and provider
    const existingActive = await Deployment.findOne({
        projectId: project._id,
        provider: normalizedProvider,
        status: { $in: [...ACTIVE_DEPLOYMENT_STATUSES] }
    })
        .sort({ createdAt: -1 })
        .lean();

    if (existingActive) {
        throw new ValidationError(
            `An active ${normalizedProvider} deployment already exists for this project (status: ${existingActive.status}).`,
            409,
            "DUPLICATE_ACTIVE_DEPLOYMENT",
            {
                existingDeploymentId: String(existingActive._id),
                existingStatus: existingActive.status
            }
        );
    }

    // 6. Verify Redis queue availability before reserving a durable record
    const redisStatus = getRedisStatus();
    if (!redisStatus.enabled || !redisStatus.connected) {
        throw new ValidationError(
            "Deployment queue is currently unavailable.",
            503,
            "DEPLOYMENT_QUEUE_UNAVAILABLE"
        );
    }

    // 7. Reserve durable Deployment record in pending_enqueue state
    const deploymentId = new mongoose.Types.ObjectId();
    const jobId = buildDeploymentJobId(String(deploymentId));
    const resolvedOperationId =
        typeof operationId === "string" && operationId.trim()
            ? operationId.trim().slice(0, 80)
            : crypto.randomUUID();

    let reserved;
    try {
        reserved = await Deployment.create({
            _id: deploymentId,
            userId: project.userId,
            projectId: project._id,
            versionId: selectedVersion?._id || null,
            versionNumber: selectedVersion?.versionNumber ?? null,
            provider: normalizedProvider,
            buildConfigSnapshot,
            status: "pending_enqueue",
            providerStatus: null,
            queueState: "pending_enqueue",
            jobId,
            operationId: resolvedOperationId,
            executionId: null,
            workerId: null,
            lockExpiresAt: null,
            lastHeartbeatAt: null,
            cancellationRequestedAt: null,
            commitSha: String(commitSha).trim(),
            progress: 0,
            processingStage: "pending_enqueue",
            attemptCount: 0,
            recoveryRequired: false,
            recoveryReason: null,
            queuedAt: null
        });
    } catch (error) {
        if (error?.code === 11000) {
            const existing = await Deployment.findOne({
                projectId: project._id,
                provider: normalizedProvider,
                status: { $in: [...ACTIVE_DEPLOYMENT_STATUSES] }
            })
                .select({ _id: 1, status: 1 })
                .lean();
            throw new ValidationError(
                `An active ${normalizedProvider} deployment already exists for this project.`,
                409,
                "DUPLICATE_ACTIVE_DEPLOYMENT",
                existing
                    ? {
                          existingDeploymentId: String(existing._id),
                          existingStatus: existing.status
                      }
                    : undefined
            );
        }
        throw error;
    }

    // 8. Enqueue minimal BullMQ job containing only deploymentId
    try {
        await addDeploymentJob(String(deploymentId));
    } catch (error) {
        const reason = String(error?.message || "Failed to add deployment job to Redis queue.").slice(0, 500);
        await Deployment.updateOne(
            {
                _id: deploymentId,
                status: "pending_enqueue",
                queueState: "pending_enqueue"
            },
            {
                $set: {
                    status: "recovery_required",
                    queueState: "recovery_required",
                    processingStage: "enqueue_failed",
                    errorCode: error?.code || "QUEUE_SUBMISSION_FAILED",
                    lastError: reason,
                    recoveryRequired: true,
                    recoveryReason: "MongoDB deployment reserved but Redis enqueue failed."
                }
            }
        ).catch(() => {});

        throw new ValidationError(
            "Deployment record was reserved, but queue submission failed. Reconciliation is required before retrying.",
            503,
            "DEPLOYMENT_ENQUEUE_FAILED",
            { deploymentId: String(deploymentId), jobId }
        );
    }

    // 9. Conditionally confirm queue submission without overwriting any more advanced state
    const confirmed = await Deployment.findOneAndUpdate(
        {
            _id: deploymentId,
            status: "pending_enqueue",
            queueState: "pending_enqueue"
        },
        {
            $set: {
                status: "queued",
                queueState: "queued",
                processingStage: "queued",
                queuedAt: new Date()
            }
        },
        { returnDocument: "after" }
    ).lean();

    const finalDoc =
        confirmed ||
        (await Deployment.findById(deploymentId).lean()) ||
        reserved.toObject();

    return formatMinimalDeploymentResponse(finalDoc);
};

export const reconcilePendingDeploymentSubmission = async (deploymentId) => {
    const oid = toObjectIdIfValid(deploymentId);
    if (!oid) {
        return { status: "invalid_id", reconciled: false };
    }

    const doc = await Deployment.findById(oid).lean();
    if (!doc) {
        return { status: "not_found", reconciled: false };
    }

    if (doc.status !== "pending_enqueue" && doc.queueState !== "pending_enqueue") {
        return { status: doc.status, reconciled: false };
    }

    const jobId = doc.jobId || buildDeploymentJobId(String(doc._id));
    const existingJob = await getDeploymentJob(jobId).catch(() => null);

    if (existingJob) {
        await Deployment.updateOne(
            {
                _id: doc._id,
                status: "pending_enqueue",
                queueState: "pending_enqueue"
            },
            {
                $set: {
                    status: "queued",
                    queueState: "queued",
                    processingStage: "queued",
                    queuedAt: doc.queuedAt || new Date(),
                    recoveryRequired: false,
                    recoveryReason: null
                }
            }
        );
        return { status: "queued", reconciled: true, jobState: existingJob.state };
    }

    await Deployment.updateOne(
        {
            _id: doc._id,
            status: "pending_enqueue",
            queueState: "pending_enqueue"
        },
        {
            $set: {
                status: "recovery_required",
                queueState: "recovery_required",
                processingStage: "missing_queue_job",
                recoveryRequired: true,
                recoveryReason: "Pending deployment job was not found in Redis queue."
            }
        }
    );
    return { status: "recovery_required", reconciled: true, jobState: "missing" };
};
