import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { StagedUpload } from "../models/stagedUpload.model.js";
import { UPLOADS_DIR, EXTRACTED_DIR, cleanupPaths } from "../utils/cleanup.js";
import { ValidationError } from "../utils/fileValidator.js";
import {
    collectProjectFileMetadata,
    hashProjectFilesStreaming
} from "./zip.service.js";

const parsePositiveInt = (raw, fallback) => {
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

const STAGED_UPLOAD_TTL_MINUTES = parsePositiveInt(
    process.env.STAGED_UPLOAD_TTL_MINUTES,
    30
);
const STAGED_UPLOAD_RETRY_MINUTES = parsePositiveInt(
    process.env.STAGED_UPLOAD_RETRY_MINUTES,
    30
);
const STAGED_UPLOAD_PER_USER_LIMIT = parsePositiveInt(
    process.env.STAGED_UPLOAD_PER_USER_LIMIT,
    5
);
const STAGED_UPLOAD_GLOBAL_LIMIT = parsePositiveInt(
    process.env.STAGED_UPLOAD_GLOBAL_LIMIT,
    100
);
const STAGED_UPLOAD_LEASE_MS = parsePositiveInt(
    process.env.STAGED_UPLOAD_LEASE_SECONDS,
    600
) * 1000;

const ttlMs = () => STAGED_UPLOAD_TTL_MINUTES * 60 * 1000;
const retryTtlMs = () => STAGED_UPLOAD_RETRY_MINUTES * 60 * 1000;

export const getStagedUploadTtlMinutes = () => STAGED_UPLOAD_TTL_MINUTES;

const hashFile = (filePath) =>
    new Promise((resolve, reject) => {
        const hash = crypto.createHash("sha256");
        const stream = fs.createReadStream(filePath);
        stream.on("error", reject);
        stream.on("data", (chunk) => hash.update(chunk));
        stream.on("end", () => resolve(hash.digest("hex")));
    });

const hashExtractedFiles = (files) => {
    const hash = crypto.createHash("sha256");
    const sorted = [...files].sort((a, b) =>
        a.relativePath.localeCompare(b.relativePath)
    );
    for (const file of sorted) {
        hash.update(`${file.relativePath}\0${file.size}\0`);
        if (Buffer.isBuffer(file.content)) {
            hash.update(file.content);
        } else {
            hash.update(String(file.content || ""));
        }
    }
    return hash.digest("hex");
};

const hashCollectedFiles = async (files) => {
    const hash = crypto.createHash("sha256");
    const sorted = [...files].sort((a, b) =>
        a.relativePath.localeCompare(b.relativePath)
    );
    for (const file of sorted) {
        const content = await fs.promises.readFile(file.fullPath);
        hash.update(`${file.relativePath}\0${file.size}\0`);
        hash.update(content);
    }
    return hash.digest("hex");
};

const ACTIVE_STAGED_STATUSES = Object.freeze([
    "uploaded",
    "analysis_queued",
    "analyzing",
    "analysis_failed",
    "processing",
    "ready",
    "repository_queued",
    "consuming",
    "retryable_failed"
]);

export const VALID_STATE_TRANSITIONS = Object.freeze({
    uploaded: ["analysis_queued", "analyzing", "cancelled", "expired"],
    analysis_queued: ["analyzing", "analysis_failed", "cancelled", "expired"],
    analyzing: ["ready", "analysis_failed", "failed", "expired"],
    analysis_failed: ["analysis_queued", "analyzing", "cancelled", "expired"],
    processing: ["ready", "failed", "cancelled", "expired"],
    ready: ["repository_queued", "consuming", "cancelled", "expired"],
    repository_queued: ["consuming", "retryable_failed", "failed", "cancelled", "expired"],
    consuming: ["consumed", "retryable_failed", "failed", "expired"],
    retryable_failed: ["repository_queued", "consuming", "cancelled", "expired"],
    failed: ["cancelled", "expired"],
    consumed: [],
    expired: [],
    cancelled: []
});

export const canTransitionStagedStatus = (fromStatus, toStatus) => {
    const allowed = VALID_STATE_TRANSITIONS[fromStatus];
    return Array.isArray(allowed) && allowed.includes(toStatus);
};

const enforceStagedUploadQuotas = async (userId) => {
    const [globalCount, userCount] = await Promise.all([
        StagedUpload.countDocuments({ status: { $in: ACTIVE_STAGED_STATUSES } }),
        StagedUpload.countDocuments({
            userId,
            status: { $in: ACTIVE_STAGED_STATUSES }
        })
    ]);

    if (globalCount >= STAGED_UPLOAD_GLOBAL_LIMIT || userCount >= STAGED_UPLOAD_PER_USER_LIMIT) {
        throw new ValidationError(
            "Temporary project upload capacity is full. Cancel an unused upload and try again.",
            429,
            "STAGED_UPLOAD_QUOTA_EXCEEDED"
        );
    }
};

export const createStagedUpload = async ({
    userId,
    uploadContext,
    file,
    extraction,
    analysisResult,
    stats
}) => {
    await cleanupExpiredStagedUploads();
    await enforceStagedUploadQuotas(userId);

    const uploadId = uploadContext.uploadId;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMs());
    const zipPath = path.join(uploadContext.uploadDir, file.filename);
    const integrityDigest = await hashFile(zipPath);
    const extractedDigest = hashExtractedFiles(extraction.files);
    const projectRootRelative = path.relative(extraction.extractDir, extraction.projectRoot)
        .split(path.sep)
        .join("/") || ".";

    const config = analysisResult?.configuration && typeof analysisResult.configuration === "object"
        ? analysisResult.configuration
        : null;

    try {
        await StagedUpload.create({
            uploadId,
            userId,
            originalFilename: file.originalname,
            zipSize: file.size,
            extractedSize: stats?.totalUncompressedBytes || 0,
            eligibleFileCount: stats?.uploadableFileCount || extraction.files.length,
            ignoredFileCount: stats?.ignoredEntryCount || 0,
            detectedFramework:
                analysisResult?.detectedFramework ||
                analysisResult?.framework ||
                null,
            projectType: analysisResult?.projectType || null,
            language: analysisResult?.language || null,
            validatedBuildConfig: config,
            integrityDigest,
            extractedDigest,
            internalStorageKey: uploadId,
            projectRootRelative,
            zipFilename: file.filename,
            status: "ready",
            operationId: null,
            lockExpiresAt: null,
            expiresAt,
            consumedAt: null
        });
    } catch (error) {
        await cleanupPaths(uploadContext.uploadDir, uploadContext.extractDir);
        throw error;
    }

    return { uploadId, expiresAt };
};

export const getStagedUploadStatus = async ({ uploadId, userId }) => {
    const staged = await StagedUpload.findOne({ uploadId, userId }).lean();
    if (!staged) {
        throw new ValidationError(
            "Temporary staged upload was not found.",
            404,
            "STAGED_UPLOAD_NOT_FOUND"
        );
    }
    return formatStagedStatus(staged);
};

const formatStagedStatus = (staged) => ({
    uploadId: staged.uploadId,
    status: staged.status,
    expiresAt: staged.expiresAt,
    originalFilename: staged.originalFilename,
    zipSize: staged.zipSize,
    eligibleFileCount: staged.eligibleFileCount,
    ignoredFileCount: staged.ignoredFileCount,
    detectedFramework: staged.detectedFramework,
    projectType: staged.projectType,
    language: staged.language
});

export const cancelStagedUpload = async ({ uploadId, userId }) => {
    const staged = await StagedUpload.findOneAndUpdate(
        {
            uploadId,
            userId,
            status: { $in: ["processing", "ready", "failed", "retryable_failed"] }
        },
        {
            $set: {
                status: "cancelled",
                expiresAt: new Date(Date.now() + 60 * 1000),
                lockExpiresAt: null
            }
        },
        { returnDocument: "after" }
    ).lean();

    if (!staged) {
        throw new ValidationError(
            "Temporary staged upload was not found or cannot be cancelled.",
            404,
            "STAGED_UPLOAD_NOT_FOUND"
        );
    }

    await cleanupPaths(
        path.join(UPLOADS_DIR, staged.internalStorageKey),
        path.join(EXTRACTED_DIR, staged.internalStorageKey)
    );
    return formatStagedStatus(staged);
};

export const claimStagedUpload = async ({
    uploadId,
    userId,
    expectedOperationId = null
}) => {
    const staged = await StagedUpload.findOne({ uploadId, userId }).lean();
    if (!staged) {
        throw new ValidationError(
            "Temporary staged upload was not found.",
            404,
            "STAGED_UPLOAD_NOT_FOUND"
        );
    }

    if (staged.status === "consumed") {
        return {
            alreadyConsumed: true,
            staged,
            snapshot: staged.resultSnapshot || null
        };
    }

    const ttlProtectedStatus =
        staged.status === "repository_queued" || staged.status === "consuming";
    if (
        staged.status === "expired" ||
        (!ttlProtectedStatus &&
            (!staged.expiresAt ||
                new Date(staged.expiresAt).getTime() <= Date.now()))
    ) {
        await StagedUpload.updateOne(
            { _id: staged._id },
            { $set: { status: "expired", lockExpiresAt: null } }
        );
        throw new ValidationError(
            "Your temporary project files have expired. Please select your ZIP file again to continue.",
            410,
            "STAGED_UPLOAD_EXPIRED"
        );
    }

    if (staged.status === "consuming") {
        const leaseValid =
            staged.lockExpiresAt &&
            new Date(staged.lockExpiresAt).getTime() > Date.now();
        if (leaseValid) {
            throw new ValidationError(
                "This staged upload is currently being processed.",
                409,
                "STAGED_UPLOAD_IN_PROGRESS"
            );
        }
    }

    if (!["ready", "failed", "retryable_failed", "consuming", "repository_queued"].includes(staged.status)) {
        throw new ValidationError(
            "This staged upload is no longer available.",
            409,
            "STAGED_UPLOAD_ALREADY_CONSUMED"
        );
    }

    const operationId = expectedOperationId || crypto.randomUUID();
    const claimed = await StagedUpload.findOneAndUpdate(
        {
            _id: staged._id,
            userId,
            status: { $in: ["ready", "failed", "retryable_failed", "consuming", "repository_queued"] }
        },
        {
            $set: {
                status: "consuming",
                operationId,
                lockExpiresAt: new Date(Date.now() + STAGED_UPLOAD_LEASE_MS),
                expiresAt: null,
                lastError: null
            }
        },
        { returnDocument: "after" }
    ).lean();

    if (!claimed) {
        throw new ValidationError(
            "This staged upload was claimed by another request.",
            409,
            "STAGED_UPLOAD_IN_PROGRESS"
        );
    }

    return { alreadyConsumed: false, staged: claimed, operationId };
};

export const loadStagedUploadFiles = async (staged) => {
    const uploadDir = path.join(UPLOADS_DIR, staged.internalStorageKey);
    const extractDir = path.join(EXTRACTED_DIR, staged.internalStorageKey);
    const zipPath = path.join(uploadDir, staged.zipFilename);

    try {
        const actualZipDigest = await hashFile(zipPath);
        if (actualZipDigest !== staged.integrityDigest) {
            throw new ValidationError(
                "Staged ZIP integrity verification failed.",
                409,
                "STAGED_UPLOAD_INTEGRITY_FAILED"
            );
        }

        const resolvedExtractDir = path.resolve(extractDir);
        const projectRoot = path.resolve(
            resolvedExtractDir,
            staged.projectRootRelative === "." ? "" : staged.projectRootRelative
        );
        if (
            projectRoot !== resolvedExtractDir &&
            !projectRoot.startsWith(resolvedExtractDir + path.sep)
        ) {
            throw new ValidationError(
                "Staged project storage path failed validation.",
                409,
                "STAGED_UPLOAD_INTEGRITY_FAILED"
            );
        }

        const files = await collectProjectFileMetadata(projectRoot);
        const actualExtractedDigest = await hashProjectFilesStreaming(files);
        if (actualExtractedDigest !== staged.extractedDigest) {
            throw new ValidationError(
                "Staged extracted-file integrity verification failed.",
                409,
                "STAGED_UPLOAD_INTEGRITY_FAILED"
            );
        }

        return {
            extractDir,
            uploadDir,
            projectRoot,
            files,
            stats: {
                rawEntryCount: null,
                ignoredEntryCount: staged.ignoredFileCount,
                extractedFileCount: files.length,
                uploadableFileCount: staged.eligibleFileCount,
                totalUncompressedBytes: staged.extractedSize
            }
        };
    } catch (error) {
        if (error instanceof ValidationError) throw error;
        throw new ValidationError(
            "Temporary staged project files are unavailable.",
            503,
            "STAGING_STORAGE_UNAVAILABLE"
        );
    }
};

export const markStagedUploadCommitPrepared = async ({
    staged,
    operationId,
    commitSha,
    treeSha = null
}) => {
    await StagedUpload.updateOne(
        {
            _id: staged._id,
            operationId
        },
        {
            $set: {
                commitSha,
                treeSha,
                lockExpiresAt: new Date(Date.now() + STAGED_UPLOAD_LEASE_MS)
            }
        }
    );
};

export const renewStagedUploadLease = async ({
    uploadId,
    operationId,
    userId
}) => {
    const renewed = await StagedUpload.findOneAndUpdate(
        {
            uploadId,
            userId,
            operationId,
            status: "consuming"
        },
        {
            $set: {
                lockExpiresAt: new Date(Date.now() + STAGED_UPLOAD_LEASE_MS)
            }
        },
        { returnDocument: "after" }
    ).lean();

    return Boolean(renewed);
};

export const markStagedUploadConsumed = async ({
    staged,
    operationId,
    projectId,
    retryToken = null,
    resultSnapshot = null,
    commitSha = null,
    treeSha = null
}) => {
    await StagedUpload.updateOne(
        {
            _id: staged._id,
            operationId
        },
        {
            $set: {
                status: "consumed",
                consumedAt: new Date(),
                lockExpiresAt: null,
                expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
                projectId: projectId || null,
                retryToken,
                commitSha,
                treeSha,
                resultSnapshot
            }
        }
    );
};

export const markStagedUploadFailed = async ({
    staged,
    operationId,
    error,
    projectId = null,
    retryToken = null,
    commitSha = null,
    treeSha = null
}) => {
    await StagedUpload.updateOne(
        {
            _id: staged._id,
            operationId
        },
        {
            $set: {
                status:
                    error?.status === 400 ||
                    error?.code === "STAGED_UPLOAD_INTEGRITY_FAILED"
                        ? "failed"
                        : "retryable_failed",
                lockExpiresAt: null,
                expiresAt: new Date(Date.now() + retryTtlMs()),
                projectId: projectId || null,
                retryToken,
                commitSha,
                treeSha,
                lastError: String(error?.message || "Staged project creation failed.")
                    .slice(0, 500)
            }
        }
    );
};

export const cleanupExpiredStagedUploads = async () => {
    const now = new Date();
    const expired = await StagedUpload.find({
        $or: [
            { status: { $in: ["uploaded", "ready", "failed", "retryable_failed", "analysis_failed", "cancelled"] }, expiresAt: { $lte: now } },
            {
                status: { $in: ["analyzing", "consuming"] },
                lockExpiresAt: { $lte: now }
            }
        ]
    }).lean();

    for (const staged of expired) {
        if (staged.status === "analyzing") {
            await StagedUpload.updateOne(
                { _id: staged._id, status: "analyzing" },
                {
                    $set: {
                        status: "analysis_failed",
                        lockExpiresAt: null,
                        queueState: "recovery_required",
                        expiresAt: new Date(Date.now() + retryTtlMs()),
                        lastError: "Staged upload analysis lease expired."
                    }
                }
            );
            continue;
        }

        if (staged.status === "consuming") {
            await StagedUpload.updateOne(
                { _id: staged._id, status: "consuming" },
                {
                    $set: {
                        status: "retryable_failed",
                        lockExpiresAt: null,
                        queueState: "recovery_required",
                        expiresAt: new Date(Date.now() + retryTtlMs()),
                        lastError: "Staged upload processing lease expired."
                    }
                }
            );
            continue;
        }

        await StagedUpload.updateOne(
            { _id: staged._id },
            { $set: { status: "expired", lockExpiresAt: null, queueState: "none" } }
        );
        await cleanupPaths(
            path.join(UPLOADS_DIR, staged.internalStorageKey),
            path.join(EXTRACTED_DIR, staged.internalStorageKey)
        );
    }

    return expired.length;
};

export const cleanupOrphanedStagedDirectories = async () => {
    const active = await StagedUpload.find(
        { status: { $in: [...ACTIVE_STAGED_STATUSES, "failed"] } },
        { internalStorageKey: 1 }
    ).lean();
    const activeKeys = new Set(
        active.map((item) => item.internalStorageKey).filter(Boolean)
    );

    for (const rootDir of [UPLOADS_DIR, EXTRACTED_DIR]) {
        let entries = [];
        try {
            entries = await fs.promises.readdir(rootDir, { withFileTypes: true });
        } catch (error) {
            if (error?.code !== "ENOENT") throw error;
        }

        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            if (!activeKeys.has(entry.name)) {
                await cleanupPaths(path.join(rootDir, entry.name));
            }
        }
    }
};


// ---------------------------------------------------------------------------
// Phase 10.2: Reusable Asynchronous Staged Upload Persistence Operations
// ---------------------------------------------------------------------------

export const createPendingStagedUpload = async ({
    userId,
    uploadContext,
    file
}) => {
    await cleanupExpiredStagedUploads();
    await enforceStagedUploadQuotas(userId);

    const uploadId = uploadContext.uploadId;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMs());
    const zipPath = path.join(uploadContext.uploadDir, file.filename);
    const integrityDigest = await hashFile(zipPath);

    const doc = await StagedUpload.create({
        uploadId,
        userId,
        originalFilename: file.originalname,
        zipSize: file.size,
        integrityDigest,
        extractedDigest: "pending",
        internalStorageKey: uploadId,
        projectRootRelative: ".",
        zipFilename: file.filename,
        status: "uploaded",
        queueState: "analysis_pending_enqueue",
        processingStage: "uploaded",
        processingProgress: 0,
        attemptCount: 0,
        expiresAt
    });

    return { uploadId, expiresAt, staged: doc.toObject() };
};

export const getStagedUploadById = async ({ uploadId, userId = null }) => {
    const query = userId ? { uploadId, userId } : { uploadId };
    return StagedUpload.findOne(query).lean();
};

export const markAnalysisQueued = async ({
    uploadId,
    userId,
    analysisJobId,
    operationId = null
}) => {
    const now = new Date();
    const updated = await StagedUpload.findOneAndUpdate(
        {
            uploadId,
            userId,
            status: { $in: ["uploaded", "analysis_failed"] }
        },
        {
            $set: {
                status: "analysis_queued",
                analysisJobId,
                operationId: operationId || crypto.randomUUID(),
                queueState: "analysis_pending_enqueue",
                processingStage: "queued",
                processingProgress: 0,
                lastError: null,
                expiresAt: null
            }
        },
        { returnDocument: "after" }
    ).lean();

    return updated;
};

export const claimAnalysisJob = async ({
    uploadId,
    operationId = null,
    allowFailedRetry = true
}) => {
    const now = new Date();
    const allowedOr = [
        { status: "analysis_queued" },
        {
            status: "analyzing",
            lockExpiresAt: { $lte: now }
        }
    ];
    if (allowFailedRetry) {
        allowedOr.push({ status: "analysis_failed" });
    }
    const query = {
        uploadId,
        $or: allowedOr
    };
    if (operationId) {
        query.operationId = operationId;
    }

    const claimed = await StagedUpload.findOneAndUpdate(
        query,
        {
            $set: {
                status: "analyzing",
                lockExpiresAt: new Date(now.getTime() + STAGED_UPLOAD_LEASE_MS),
                processingStartedAt: now,
                lastProgressAt: now,
                processingStage: "extracting",
                expiresAt: null,
                lastError: null
            },
            $inc: { attemptCount: 1 }
        },
        { returnDocument: "after" }
    ).lean();

    return claimed;
};

export const recordStagedProgress = async ({
    uploadId,
    operationId,
    processingStage,
    processingProgress
}) => {
    const now = new Date();
    const clampedProgress = Math.max(0, Math.min(100, Number(processingProgress) || 0));

    return StagedUpload.findOneAndUpdate(
        {
            uploadId,
            operationId,
            status: { $in: ["analyzing", "consuming"] }
        },
        {
            $set: {
                processingStage,
                processingProgress: clampedProgress,
                lastProgressAt: now,
                lockExpiresAt: new Date(now.getTime() + STAGED_UPLOAD_LEASE_MS)
            }
        },
        { returnDocument: "after" }
    ).lean();
};

export const recordAnalysisResult = async ({
    uploadId,
    operationId,
    extraction,
    analysisResult,
    stats,
    extractedDigest,
    projectRootRelative
}) => {
    const now = new Date();
    const config =
        analysisResult?.configuration && typeof analysisResult.configuration === "object"
            ? analysisResult.configuration
            : null;

    return StagedUpload.findOneAndUpdate(
        {
            uploadId,
            operationId,
            status: "analyzing"
        },
        {
            $set: {
                status: "ready",
                queueState: "none",
                lockExpiresAt: null,
                processingCompletedAt: now,
                lastProgressAt: now,
                processingStage: "analyzed",
                processingProgress: 100,
                extractedSize: stats?.totalUncompressedBytes || 0,
                eligibleFileCount: stats?.uploadableFileCount || extraction?.files?.length || 0,
                ignoredFileCount: stats?.ignoredEntryCount || 0,
                detectedFramework:
                    analysisResult?.detectedFramework ||
                    analysisResult?.framework ||
                    null,
                projectType: analysisResult?.projectType || null,
                language: analysisResult?.language || null,
                validatedBuildConfig: config,
                extractedDigest,
                projectRootRelative: projectRootRelative || ".",
                expiresAt: new Date(now.getTime() + ttlMs()),
                lastError: null
            }
        },
        { returnDocument: "after" }
    ).lean();
};

export const recordAnalysisFailure = async ({
    uploadId,
    operationId,
    error,
    retryable = true
}) => {
    const now = new Date();
    return StagedUpload.findOneAndUpdate(
        {
            uploadId,
            operationId,
            status: { $in: ["analysis_queued", "analyzing"] }
        },
        {
            $set: {
                status: retryable ? "analysis_failed" : "failed",
                queueState: retryable ? "recovery_required" : "none",
                lockExpiresAt: null,
                processingCompletedAt: now,
                processingStage: "failed",
                expiresAt: new Date(now.getTime() + retryTtlMs()),
                lastError: String(error?.message || "Staged project analysis failed.").slice(0, 500)
            }
        },
        { returnDocument: "after" }
    ).lean();
};

export const saveApprovedConfiguration = async ({
    uploadId,
    userId,
    validatedBuildConfig
}) => {
    return StagedUpload.findOneAndUpdate(
        {
            uploadId,
            userId,
            status: "ready"
        },
        {
            $set: {
                validatedBuildConfig,
                expiresAt: new Date(Date.now() + ttlMs())
            }
        },
        { returnDocument: "after" }
    ).lean();
};

export const markRepositoryQueued = async ({
    uploadId,
    userId,
    repositoryJobId,
    operationId = null
}) => {
    const now = new Date();
    return StagedUpload.findOneAndUpdate(
        {
            uploadId,
            userId,
            status: { $in: ["ready", "retryable_failed"] }
        },
        {
            $set: {
                status: "repository_queued",
                repositoryJobId,
                operationId: operationId || crypto.randomUUID(),
                queueState: "repository_pending_enqueue",
                processingStage: "queued",
                processingProgress: 0,
                lastError: null,
                expiresAt: null
            }
        },
        { returnDocument: "after" }
    ).lean();
};

export const isStagedUploadRetryEligible = (staged, maxAttempts = 3) => {
    if (!staged) return false;
    if (!["analysis_failed", "retryable_failed"].includes(staged.status)) {
        return false;
    }
    if (!staged.expiresAt || new Date(staged.expiresAt).getTime() <= Date.now()) {
        return false;
    }
    return (staged.attemptCount || 0) < maxAttempts;
};

export const findStagedUploadsRequiringRecovery = async ({ limit = 50 } = {}) => {
    const now = new Date();
    return StagedUpload.find({
        $or: [
            {
                queueState: {
                    $in: [
                        "analysis_pending_enqueue",
                        "repository_pending_enqueue",
                        "recovery_required"
                    ]
                }
            },
            {
                status: { $in: ["analyzing", "consuming"] },
                lockExpiresAt: { $lte: now }
            }
        ]
    })
        .sort({ updatedAt: 1 })
        .limit(limit)
        .lean();
};

export const confirmAnalysisQueued = async ({ uploadId, operationId }) => {
    return StagedUpload.findOneAndUpdate(
        {
            uploadId,
            operationId,
            status: "analysis_queued",
            queueState: "analysis_pending_enqueue"
        },
        {
            $set: {
                queueState: "analysis_queued"
            }
        },
        { returnDocument: "after" }
    ).lean();
};

export const confirmRepositoryQueued = async ({ uploadId, operationId }) => {
    return StagedUpload.findOneAndUpdate(
        {
            uploadId,
            operationId,
            status: "repository_queued",
            queueState: "repository_pending_enqueue"
        },
        {
            $set: {
                queueState: "repository_queued"
            }
        },
        { returnDocument: "after" }
    ).lean();
};

export const recordEnqueueFailure = async ({ uploadId, operationId, error }) => {
    return StagedUpload.findOneAndUpdate(
        {
            uploadId,
            operationId,
            status: { $in: ["analysis_queued", "repository_queued"] }
        },
        {
            $set: {
                queueState: "recovery_required",
                expiresAt: new Date(Date.now() + retryTtlMs()),
                lastError: String(error?.message || "Failed to enqueue background job.").slice(0, 500)
            }
        },
        { returnDocument: "after" }
    ).lean();
};

// ---------------------------------------------------------------------------
// Phase 10.8A.2: Cooperative Cancellation and Safe Cleanup Helpers
// ---------------------------------------------------------------------------

const safeCleanupStagedDirs = async (internalStorageKey) => {
    if (!internalStorageKey || typeof internalStorageKey !== "string") {
        return { cleaned: false };
    }
    const safeKey = path.basename(internalStorageKey);
    if (safeKey !== internalStorageKey || safeKey === "." || safeKey === "..") {
        return { cleaned: false };
    }
    const uploadDir = path.resolve(UPLOADS_DIR, safeKey);
    const extractDir = path.resolve(EXTRACTED_DIR, safeKey);
    const uploadsRoot = path.resolve(UPLOADS_DIR);
    const extractedRoot = path.resolve(EXTRACTED_DIR);

    const targets = [];
    if (uploadDir.startsWith(uploadsRoot + path.sep)) targets.push(uploadDir);
    if (extractDir.startsWith(extractedRoot + path.sep)) targets.push(extractDir);

    if (targets.length === 0) return { cleaned: false };
    await cleanupPaths(...targets);
    return { cleaned: true };
};

export const checkCancellationRequested = async ({ uploadId }) => {
    const doc = await StagedUpload.findOne(
        { uploadId },
        { status: 1, processingStage: 1 }
    ).lean();
    if (!doc) return true;
    return doc.status === "cancelled" || doc.processingStage === "cancellation_requested";
};

export const finalizeCancelledUpload = async ({ uploadId, operationId = null }) => {
    const query = { uploadId };
    if (operationId) {
        query.operationId = operationId;
    }
    const updated = await StagedUpload.findOneAndUpdate(
        query,
        {
            $set: {
                status: "cancelled",
                processingStage: "cancelled",
                queueState: "none",
                lockExpiresAt: null,
                processingCompletedAt: new Date(),
                expiresAt: new Date(Date.now() + 60 * 1000)
            }
        },
        { returnDocument: "after" }
    ).lean();

    if (updated?.internalStorageKey) {
        await safeCleanupStagedDirs(updated.internalStorageKey).catch(() => {});
    }
    return updated;
};

export const requestStagedUploadCancellation = async ({ uploadId, userId }) => {
    const staged = await StagedUpload.findOne({ uploadId, userId }).lean();
    if (!staged) {
        throw new ValidationError(
            "Staged upload not found.",
            404,
            "STAGED_UPLOAD_NOT_FOUND"
        );
    }

    if (staged.status === "cancelled") {
        return { status: "cancelled", idempotent: true, staged };
    }

    if (staged.status === "consumed") {
        throw new ValidationError(
            "Completed projects cannot be cancelled via staged upload cancellation.",
            409,
            "ALREADY_CONSUMED"
        );
    }

    if (staged.status === "analyzing" || staged.status === "consuming") {
        const updated = await StagedUpload.findOneAndUpdate(
            {
                _id: staged._id,
                userId,
                status: { $in: ["analyzing", "consuming"] }
            },
            {
                $set: {
                    processingStage: "cancellation_requested",
                    queueState: "none"
                }
            },
            { returnDocument: "after" }
        ).lean();

        return {
            status: "cancellation_requested",
            idempotent: false,
            staged: updated || staged
        };
    }

    const cancelled = await StagedUpload.findOneAndUpdate(
        {
            _id: staged._id,
            userId,
            status: {
                $in: [
                    "uploaded",
                    "analysis_queued",
                    "analysis_failed",
                    "processing",
                    "ready",
                    "repository_queued",
                    "retryable_failed",
                    "failed",
                    "expired"
                ]
            }
        },
        {
            $set: {
                status: "cancelled",
                processingStage: "cancelled",
                queueState: "none",
                lockExpiresAt: null,
                processingCompletedAt: new Date(),
                expiresAt: new Date(Date.now() + 60 * 1000)
            }
        },
        { returnDocument: "after" }
    ).lean();

    if (cancelled?.internalStorageKey) {
        await safeCleanupStagedDirs(cancelled.internalStorageKey).catch(() => {});
    }

    return {
        status: "cancelled",
        idempotent: false,
        staged: cancelled || staged
    };
};
