import mongoose from "mongoose";

import { Project } from "../models/project.model.js";
import {
    MAX_VERSION_HISTORY_BYTES,
    ProjectVersion
} from "../models/projectVersion.model.js";
import { ValidationError } from "../utils/fileValidator.js";

const MAX_VERSION_PAGE_SIZE = 50;
const DEFAULT_VERSION_PAGE_SIZE = 10;

const toObjectIdIfValid = (id) => {
    if (id instanceof mongoose.Types.ObjectId) {
        return id;
    }
    if (typeof id === "string" && mongoose.isValidObjectId(id)) {
        return new mongoose.Types.ObjectId(id);
    }
    return id;
};

const isTransactionUnsupportedError = (error) => {
    const msg = String(error?.message || "");
    return (
        error?.code === 20 ||
        /transaction numbers are only allowed on a replica set|transactions are not supported/i.test(msg)
    );
};

const sanitizeBuildConfig = (cfg) => {
    const src = cfg && typeof cfg === "object" ? cfg : {};
    const cleanStr = (val) => {
        if (typeof val !== "string") return null;
        const trimmed = val.trim();
        return trimmed.length > 0 ? trimmed : null;
    };
    return {
        buildCommand: cleanStr(src.buildCommand),
        installCommand: cleanStr(src.installCommand),
        startCommand: cleanStr(src.startCommand),
        outputDir: cleanStr(src.outputDir),
        rootDirectory: cleanStr(src.rootDirectory),
        packageManager: cleanStr(src.packageManager)?.toLowerCase() ?? null,
        runtimeVersion: cleanStr(src.runtimeVersion)
    };
};

const logVersionStage = (stage, data = {}) => {
    const safe = { stage, ...data };
    console.log("[VersionUpdate]", JSON.stringify(safe));
};

const logVersionFailure = (stage, projectId, error, extra = {}) => {
    const validationPaths =
        error?.errors && typeof error.errors === "object"
            ? Object.keys(error.errors)
            : [];
    const safe = {
        stage,
        projectId: projectId ? String(projectId) : null,
        errorName: error?.name || "Error",
        errorCode: error?.code ?? null,
        keyPattern: error?.keyPattern || null,
        validationPaths,
        errorLabels: Array.isArray(error?.errorLabels) ? error.errorLabels : [],
        message: String(error?.message || "Unknown error").slice(0, 300),
        ...extra
    };
    console.error("[VersionUpdate]", JSON.stringify(safe));
};

const resolvePreviousCommitSha = ({ source, commitSha, previousCommitSha, fallbackSha }) => {
    // Initial uploads and baseline snapshots have no preceding tracked source commit.
    if (source === "initial_upload" || source === "baseline") {
        return null;
    }

    if (previousCommitSha !== undefined) {
        if (typeof previousCommitSha === "string" && previousCommitSha.trim()) {
            const candidate = previousCommitSha.trim();
            return candidate === commitSha ? null : candidate;
        }
        return null;
    }

    if (typeof fallbackSha === "string" && fallbackSha.trim()) {
        const candidate = fallbackSha.trim();
        return candidate === commitSha ? null : candidate;
    }

    return null;
};

/**
 * Estimates serialized BSON size of a parent history document + next entry
 * before attempting an append (MongoDB 16 MiB document limit protection).
 */
export const estimateBsonSizeBytes = (obj) => {
    try {
        if (mongoose.mongo?.BSON?.calculateObjectSize) {
            return mongoose.mongo.BSON.calculateObjectSize(obj);
        }
    } catch {
        // Fallback to UTF-8 JSON byte length
    }
    return Buffer.byteLength(JSON.stringify(obj), "utf8");
};

export const assertVersionHistoryCapacity = ({
    currentHistorySizeBytes = 0,
    nextEntry
}) => {
    const nextEntryBytes = estimateBsonSizeBytes(nextEntry);
    const projectedBytes = currentHistorySizeBytes + nextEntryBytes;
    if (projectedBytes > MAX_VERSION_HISTORY_BYTES) {
        throw new ValidationError(
            "This project has reached the safe maximum version history size. Older versions were preserved without modification.",
            409,
            "VERSION_HISTORY_CAPACITY_REACHED",
            {
                projectedBytes,
                maxAllowedBytes: MAX_VERSION_HISTORY_BYTES
            }
        );
    }
    return { nextEntryBytes, projectedBytes };
};

export const formatProjectVersionResponse = (entry, { projectId = null } = {}) => {
    if (!entry) {
        return null;
    }
    const src = typeof entry.toObject === "function" ? entry.toObject() : entry;
    return {
        id: String(src._id || src.id),
        projectId: src.projectId ? String(src.projectId) : projectId ? String(projectId) : null,
        versionNumber: src.versionNumber,
        repositoryId: src.repositoryId,
        commitSha: src.commitSha,
        previousCommitSha: src.previousCommitSha ?? null,
        treeSha: src.treeSha ?? null,
        branch: src.branch || "main",
        source: src.source,
        restoredFromVersionId: src.restoredFromVersionId
            ? String(src.restoredFromVersionId)
            : null,
        versionMessage: src.versionMessage ?? null,
        uploadedZipFilename: src.uploadedZipFilename ?? null,
        uploadedFilesCount: src.uploadedFilesCount ?? null,
        detectedFramework: src.detectedFramework ?? null,
        language: src.language ?? null,
        projectType: src.projectType ?? null,
        buildConfig: sanitizeBuildConfig(src.buildConfig),
        capturedAt: src.capturedAt ?? null,
        createdAt: src.createdAt ?? null
    };
};

/**
 * Finds an embedded version entry by (projectId, repositoryId, commitSha)
 * using MongoDB $elemMatch projection so the full versions array is never returned.
 */
export const findVersionByCommit = async ({
    projectId,
    repositoryId,
    commitSha,
    ProjectVersionModel = ProjectVersion,
    session = null
}) => {
    if (!projectId || !Number.isInteger(repositoryId) || !commitSha) {
        return null;
    }
    const query = ProjectVersionModel.findOne(
        {
            projectId: toObjectIdIfValid(projectId),
            versions: {
                $elemMatch: { repositoryId, commitSha }
            }
        },
        {
            projectId: 1,
            versions: {
                $elemMatch: { repositoryId, commitSha }
            }
        }
    );
    if (session) {
        query.session(session);
    }
    const doc = await query.lean();
    const entry = doc?.versions?.[0] || null;
    return formatProjectVersionResponse(entry, { projectId });
};

/**
 * Atomically ensures legacy projects with github.lastCommitSha but zero embedded
 * version entries capture their existing commit as baseline Version 1 inside
 * the single parent `project_versions` document before appending Version 2.
 */
export const ensureBaselineVersion = async ({
    project,
    session = null,
    ProjectModel = Project,
    ProjectVersionModel = ProjectVersion
}) => {
    if (!project || !project._id) {
        return null;
    }
    const currentVersionNumber = Number.isInteger(project.latestVersionNumber)
        ? project.latestVersionNumber
        : 0;
    if (currentVersionNumber > 0 && project.latestVersionId) {
        return null;
    }

    const gh = project.github;
    if (!gh || !Number.isInteger(gh.repositoryId) || !gh.lastCommitSha) {
        return null;
    }

    const existing = await findVersionByCommit({
        projectId: project._id,
        repositoryId: gh.repositoryId,
        commitSha: gh.lastCommitSha,
        ProjectVersionModel,
        session
    });
    if (existing) {
        return existing;
    }

    const entryId = new mongoose.Types.ObjectId();
    const now = new Date();
    const baselineEntry = {
        _id: entryId,
        versionNumber: 1,
        repositoryId: gh.repositoryId,
        commitSha: gh.lastCommitSha,
        previousCommitSha: null,
        treeSha: null,
        branch: gh.defaultBranch || "main",
        source: "baseline",
        restoredFromVersionId: null,
        versionMessage: "Existing project snapshot",
        uploadedZipFilename: null,
        uploadedFilesCount: null,
        detectedFramework: project.detectedFramework ?? null,
        language: project.language ?? null,
        projectType: project.projectType ?? null,
        buildConfig: sanitizeBuildConfig(project.buildConfig),
        capturedAt: now,
        createdAt: project.createdAt || now
    };

    const existingHistory = await ProjectVersionModel.findOne(
        { projectId: project._id },
        { _id: 1, totalVersions: 1 }
    )
        .session(session)
        .lean();

    if (!existingHistory) {
        await ProjectVersionModel.create(
            [
                {
                    projectId: project._id,
                    userId: toObjectIdIfValid(project.userId),
                    repositoryId: gh.repositoryId,
                    latestVersionNumber: 1,
                    totalVersions: 1,
                    versions: [baselineEntry]
                }
            ],
            { session }
        );
    } else {
        await ProjectVersionModel.updateOne(
            {
                projectId: project._id,
                "versions.commitSha": { $ne: gh.lastCommitSha },
                "versions.versionNumber": { $ne: 1 }
            },
            {
                $push: { versions: baselineEntry },
                $inc: { totalVersions: 1 },
                $set: { latestVersionNumber: 1 }
            },
            { session }
        );
    }

    await ProjectModel.updateOne(
        { _id: project._id },
        {
            $set: {
                latestVersionId: entryId,
                latestVersionNumber: 1
            }
        },
        { session }
    );

    return formatProjectVersionResponse(baselineEntry, { projectId: project._id });
};

/**
 * Atomically appends a new immutable embedded version entry into the project's
 * single parent `project_versions` document and updates the `projects` document
 * within the same MongoDB transaction.
 */
export const createProjectVersion = async ({
    projectId,
    userId,
    role = "client",
    repositoryId,
    commitSha,
    previousCommitSha = undefined,
    treeSha = null,
    branch = "main",
    source = "updated_upload",
    restoredFromVersionId = null,
    versionMessage = null,
    uploadedZipFilename = null,
    uploadedFilesCount = null,
    metadata = null,
    expectedVersionNumber = null,
    operationId = null,
    clearSourceUpdateLock = false,
    ProjectModel = Project,
    ProjectVersionModel = ProjectVersion,
    connection = mongoose.connection
}) => {
    const targetProjectId = toObjectIdIfValid(projectId);
    const ownerObjectId = toObjectIdIfValid(userId);
    let session = null;

    try {
        session = await connection.startSession();
    } catch (error) {
        if (isTransactionUnsupportedError(error)) {
            throw new ValidationError(
                "MongoDB transactions are required for safe version allocation.",
                503,
                "TRANSACTIONS_UNSUPPORTED"
            );
        }
        throw error;
    }

    let createdVersion = null;
    let updatedProject = null;
    let alreadyPersisted = false;
    let currentStage = "START";

    logVersionStage("START", {
        projectId: String(targetProjectId),
        source,
        expectedVersionNumber
    });

    try {
        await session.withTransaction(async () => {
            currentStage = "DB_TRANSACTION_STARTED";
            logVersionStage(currentStage, { projectId: String(targetProjectId) });

            const filter = {
                _id: targetProjectId,
                ...(role === "admin" ? {} : { userId: ownerObjectId })
            };
            if (operationId) {
                filter["sourceUpdate.operationId"] = operationId;
            }

            const project = await ProjectModel.findOne(filter).session(session).lean();
            if (!project) {
                throw new ValidationError(
                    "Project not found or version state changed before persistence.",
                    409,
                    "VERSION_PERSISTENCE_CONFLICT"
                );
            }

            currentStage = "PROJECT_LOADED";
            logVersionStage(currentStage, {
                projectId: String(targetProjectId),
                storedLatestVersion: project.latestVersionNumber || 0
            });

            // Idempotent recovery: check if (repositoryId, commitSha) already exists inside versions[]
            const duplicateCommit = await findVersionByCommit({
                projectId: targetProjectId,
                repositoryId,
                commitSha,
                ProjectVersionModel,
                session
            });

            if (duplicateCommit) {
                alreadyPersisted = true;
                createdVersion = duplicateCommit;
                const reconcileSet = {
                    "github.lastCommitSha": commitSha,
                    "github.defaultBranch": branch || project.github?.defaultBranch || "main"
                };
                if ((project.latestVersionNumber || 0) < duplicateCommit.versionNumber) {
                    reconcileSet.latestVersionId = toObjectIdIfValid(duplicateCommit.id);
                    reconcileSet.latestVersionNumber = duplicateCommit.versionNumber;
                }
                if (clearSourceUpdateLock) {
                    reconcileSet["sourceUpdate.status"] = "idle";
                    reconcileSet["sourceUpdate.operationId"] = null;
                    reconcileSet["sourceUpdate.lockExpiresAt"] = null;
                    reconcileSet["sourceUpdate.lastError"] = null;
                    reconcileSet["sourceUpdate.pendingCommitSha"] = null;
                    reconcileSet["sourceUpdate.pendingTreeSha"] = null;
                    reconcileSet["sourceUpdate.expectedCommitSha"] = null;
                    reconcileSet["sourceUpdate.expectedVersionNumber"] = null;
                    reconcileSet["sourceUpdate.operationType"] = null;
                    reconcileSet["sourceUpdate.targetVersionId"] = null;
                    reconcileSet["sourceUpdate.targetVersionNumber"] = null;
                }
                updatedProject = await ProjectModel.findOneAndUpdate(
                    { _id: targetProjectId },
                    { $set: reconcileSet },
                    { returnDocument: "after", session }
                ).lean();
                return;
            }

            let baseVersionNumber = Number.isInteger(project.latestVersionNumber)
                ? project.latestVersionNumber
                : 0;
            if (source === "updated_upload" && baseVersionNumber === 0 && project.github?.lastCommitSha) {
                const baseline = await ensureBaselineVersion({
                    project,
                    session,
                    ProjectModel,
                    ProjectVersionModel
                });
                if (baseline) {
                    baseVersionNumber = baseline.versionNumber;
                }
            }

            if (
                expectedVersionNumber !== null &&
                expectedVersionNumber !== undefined &&
                baseVersionNumber !== expectedVersionNumber
            ) {
                throw new ValidationError(
                    `Version conflict: expected version ${expectedVersionNumber}, but current version is ${baseVersionNumber}.`,
                    409,
                    "VERSION_CONFLICT"
                );
            }

            const nextVersionNumber = baseVersionNumber + 1;
            const safeFilename = typeof uploadedZipFilename === "string" && uploadedZipFilename.trim()
                ? uploadedZipFilename.trim().replace(/[/\\]/g, "_").slice(0, 200)
                : null;
            const safeMessage = typeof versionMessage === "string" && versionMessage.trim()
                ? versionMessage.trim().slice(0, 240)
                : null;

            const versionEntryId = new mongoose.Types.ObjectId();
            const now = new Date();
            const resolvedPrevSha = resolvePreviousCommitSha({
                source,
                commitSha,
                previousCommitSha,
                fallbackSha: project.github?.lastCommitSha ?? null
            });

            const newEntry = {
                _id: versionEntryId,
                versionNumber: nextVersionNumber,
                repositoryId,
                commitSha,
                previousCommitSha: resolvedPrevSha,
                treeSha: treeSha ?? null,
                branch: branch || project.github?.defaultBranch || "main",
                source,
                restoredFromVersionId: restoredFromVersionId
                    ? toObjectIdIfValid(restoredFromVersionId)
                    : null,
                versionMessage: safeMessage,
                uploadedZipFilename: safeFilename,
                uploadedFilesCount: Number.isInteger(uploadedFilesCount) ? uploadedFilesCount : null,
                detectedFramework: metadata?.framework ?? project.detectedFramework ?? null,
                language: metadata?.programmingLanguage ?? project.language ?? null,
                projectType: metadata?.projectType ?? project.projectType ?? null,
                buildConfig: metadata
                    ? sanitizeBuildConfig({
                        buildCommand: metadata.buildCommand ?? project.buildConfig?.buildCommand ?? null,
                        installCommand: metadata.installCommand ?? project.buildConfig?.installCommand ?? null,
                        startCommand: metadata.startCommand ?? project.buildConfig?.startCommand ?? null,
                        outputDir: metadata.outputDir ?? project.buildConfig?.outputDir ?? null,
                        rootDirectory: metadata.rootDirectory ?? project.buildConfig?.rootDirectory ?? null,
                        packageManager: metadata.packageManager ?? project.buildConfig?.packageManager ?? null,
                        runtimeVersion: project.buildConfig?.runtimeVersion ?? null
                    })
                    : sanitizeBuildConfig(project.buildConfig),
                capturedAt: now,
                createdAt: now
            };

            // Detect unmigrated flat documents in `project_versions` and fail clearly
            const unmigratedFlatDoc = await ProjectVersionModel.findOne(
                { projectId: targetProjectId, versions: { $exists: false } },
                { _id: 1, versionNumber: 1 }
            )
                .session(session)
                .lean();
            if (unmigratedFlatDoc) {
                throw new ValidationError(
                    "project_versions contains unmigrated flat documents. Run scripts/migrateProjectVersions.js before appending new embedded versions.",
                    409,
                    "VERSION_SCHEMA_MIGRATION_REQUIRED"
                );
            }

            // Measure existing parent document BSON size via aggregation (never loads whole versions[] into Node)
            currentStage = "HISTORY_FOUND";
            const [sizeStats] = await ProjectVersionModel.aggregate([
                { $match: { projectId: targetProjectId } },
                {
                    $project: {
                        _id: 1,
                        latestVersionNumber: 1,
                        totalVersions: 1,
                        docSize: { $bsonSize: "$$ROOT" }
                    }
                }
            ]).session(session);

            logVersionStage(currentStage, {
                projectId: String(targetProjectId),
                found: Boolean(sizeStats),
                parentId: sizeStats?._id ? String(sizeStats._id) : null,
                parentLatestVersion: sizeStats?.latestVersionNumber ?? null,
                parentTotalVersions: sizeStats?.totalVersions ?? null,
                docSizeBytes: sizeStats?.docSize ?? 0
            });
            logVersionStage("CURRENT_VERSION", {
                projectId: String(targetProjectId),
                currentVersionNumber: baseVersionNumber
            });
            logVersionStage("NEXT_VERSION", {
                projectId: String(targetProjectId),
                nextVersionNumber
            });

            if (!sizeStats) {
                // First version for this project -> create the single parent document
                currentStage = "VERSION_INSERT_STARTED";
                assertVersionHistoryCapacity({ currentHistorySizeBytes: 0, nextEntry: newEntry });
                await ProjectVersionModel.create(
                    [
                        {
                            projectId: targetProjectId,
                            userId: toObjectIdIfValid(project.userId),
                            repositoryId,
                            latestVersionNumber: nextVersionNumber,
                            totalVersions: 1,
                            versions: [newEntry]
                        }
                    ],
                    { session }
                );
                logVersionStage("VERSION_APPEND_RESULT", {
                    projectId: String(targetProjectId),
                    mode: "insert_parent",
                    versionNumber: nextVersionNumber
                });
            } else {
                // Subsequent version -> verify capacity & atomically $push + $inc
                currentStage = "VERSION_APPEND_STARTED";
                assertVersionHistoryCapacity({
                    currentHistorySizeBytes: sizeStats.docSize || 0,
                    nextEntry: newEntry
                });

                logVersionStage(currentStage, {
                    projectId: String(targetProjectId),
                    parentId: String(sizeStats._id),
                    expectedLatestVersion: baseVersionNumber,
                    nextVersionNumber
                });

                const appendResult = await ProjectVersionModel.updateOne(
                    {
                        _id: sizeStats._id,
                        projectId: targetProjectId,
                        latestVersionNumber: baseVersionNumber,
                        "versions.versionNumber": { $ne: nextVersionNumber },
                        "versions.commitSha": { $ne: commitSha }
                    },
                    {
                        $push: { versions: newEntry },
                        $inc: {
                            latestVersionNumber: 1,
                            totalVersions: 1
                        }
                    },
                    { session }
                );

                logVersionStage("VERSION_APPEND_RESULT", {
                    projectId: String(targetProjectId),
                    matchedCount: appendResult.matchedCount,
                    modifiedCount: appendResult.modifiedCount
                });

                if (appendResult.modifiedCount !== 1) {
                    const reason =
                        sizeStats.latestVersionNumber !== baseVersionNumber
                            ? `counter_mismatch(parent=${sizeStats.latestVersionNumber}, project=${baseVersionNumber})`
                            : "duplicate_version_or_commit";
                    throw new ValidationError(
                        `Version conflict while appending version (${reason}).`,
                        409,
                        "VERSION_CONFLICT",
                        {
                            matchedCount: appendResult.matchedCount,
                            modifiedCount: appendResult.modifiedCount,
                            expectedVersionNumber: baseVersionNumber,
                            storedParentVersionNumber: sizeStats.latestVersionNumber
                        }
                    );
                }
            }

            const projectSet = {
                latestVersionId: versionEntryId,
                latestVersionNumber: nextVersionNumber,
                "github.lastCommitSha": commitSha,
                "github.defaultBranch": branch || project.github?.defaultBranch || "main"
            };

            if (metadata) {
                if (typeof metadata.framework === "string" && metadata.framework.trim()) {
                    projectSet.detectedFramework = metadata.framework.trim().slice(0, 100);
                }
                if (typeof metadata.programmingLanguage === "string" && metadata.programmingLanguage.trim()) {
                    projectSet.language = metadata.programmingLanguage.trim().slice(0, 60);
                }
                if (metadata.projectType) {
                    projectSet.projectType = metadata.projectType;
                }
            }

            if (clearSourceUpdateLock) {
                projectSet["sourceUpdate.status"] = "idle";
                projectSet["sourceUpdate.operationId"] = null;
                projectSet["sourceUpdate.lockExpiresAt"] = null;
                projectSet["sourceUpdate.lastError"] = null;
                projectSet["sourceUpdate.pendingCommitSha"] = null;
                projectSet["sourceUpdate.pendingTreeSha"] = null;
                projectSet["sourceUpdate.expectedCommitSha"] = null;
                projectSet["sourceUpdate.expectedVersionNumber"] = null;
                projectSet["sourceUpdate.operationType"] = null;
                projectSet["sourceUpdate.targetVersionId"] = null;
                projectSet["sourceUpdate.targetVersionNumber"] = null;
            }

            currentStage = "PROJECT_UPDATE_RESULT";
            updatedProject = await ProjectModel.findOneAndUpdate(
                { _id: targetProjectId },
                { $set: projectSet },
                { returnDocument: "after", session }
            ).lean();

            logVersionStage(currentStage, {
                projectId: String(targetProjectId),
                updated: Boolean(updatedProject),
                latestVersionNumber: updatedProject?.latestVersionNumber ?? null
            });

            createdVersion = newEntry;
        });

        logVersionStage("TRANSACTION_COMMITTED", {
            projectId: String(targetProjectId),
            versionNumber: createdVersion?.versionNumber ?? null,
            alreadyPersisted
        });

        return {
            alreadyPersisted,
            version: formatProjectVersionResponse(createdVersion, { projectId: targetProjectId }),
            project: updatedProject
        };
    } catch (error) {
        logVersionFailure(currentStage, targetProjectId, error, {
            expectedVersionNumber
        });
        if (isTransactionUnsupportedError(error)) {
            throw new ValidationError(
                "MongoDB transactions are required for safe version allocation.",
                503,
                "TRANSACTIONS_UNSUPPORTED"
            );
        }
        throw error;
    } finally {
        if (session) {
            await session.endSession();
        }
    }
};

/**
 * Retrieves newest-first paginated embedded versions using MongoDB aggregation
 * ($reverseArray + $slice) so the entire versions array is never returned.
 */
export const getProjectVersions = async ({
    projectId,
    page = 1,
    limit = DEFAULT_VERSION_PAGE_SIZE,
    ProjectVersionModel = ProjectVersion
}) => {
    const safePage = Number.isInteger(Number(page)) && Number(page) >= 1
        ? Number(page)
        : 1;
    const rawLimit = Number.isInteger(Number(limit)) && Number(limit) >= 1
        ? Number(limit)
        : DEFAULT_VERSION_PAGE_SIZE;
    const safeLimit = Math.min(rawLimit, MAX_VERSION_PAGE_SIZE);
    const skip = (safePage - 1) * safeLimit;
    const targetProjectId = toObjectIdIfValid(projectId);

    const [result] = await ProjectVersionModel.aggregate([
        { $match: { projectId: targetProjectId } },
        {
            $project: {
                _id: 0,
                total: { $size: { $ifNull: ["$versions", []] } },
                pageVersions: {
                    $slice: [
                        { $reverseArray: { $ifNull: ["$versions", []] } },
                        skip,
                        safeLimit
                    ]
                }
            }
        }
    ]);

    const total = result?.total || 0;
    const pageVersions = result?.pageVersions || [];
    const totalPages = total === 0 ? 0 : Math.ceil(total / safeLimit);

    return {
        versions: pageVersions.map((entry) =>
            formatProjectVersionResponse(entry, { projectId: targetProjectId })
        ),
        pagination: {
            page: safePage,
            limit: safeLimit,
            total,
            totalPages
        }
    };
};

/**
 * Retrieves ONE embedded version entry by versionNumber via $elemMatch projection.
 */
export const getProjectVersionByNumber = async ({
    projectId,
    versionNumber,
    ProjectVersionModel = ProjectVersion
}) => {
    const parsedNum = Number(versionNumber);
    if (!Number.isInteger(parsedNum) || parsedNum < 1) {
        throw new ValidationError(
            "Version number must be a positive integer.",
            400,
            "INVALID_VERSION_NUMBER"
        );
    }

    const targetProjectId = toObjectIdIfValid(projectId);
    const doc = await ProjectVersionModel.findOne(
        {
            projectId: targetProjectId,
            "versions.versionNumber": parsedNum
        },
        {
            projectId: 1,
            versions: { $elemMatch: { versionNumber: parsedNum } }
        }
    ).lean();

    const entry = doc?.versions?.[0] || null;
    if (!entry) {
        throw new ValidationError(
            `Version ${parsedNum} not found for this project.`,
            404,
            "VERSION_NOT_FOUND"
        );
    }

    return formatProjectVersionResponse(entry, { projectId: targetProjectId });
};

/**
 * Retrieves only the latest embedded version entry using $slice: -1.
 */
export const getLatestProjectVersion = async ({
    projectId,
    ProjectVersionModel = ProjectVersion
}) => {
    const targetProjectId = toObjectIdIfValid(projectId);
    const doc = await ProjectVersionModel.findOne(
        { projectId: targetProjectId },
        { projectId: 1, versions: { $slice: -1 } }
    ).lean();

    const entry = doc?.versions?.[0] || null;
    return formatProjectVersionResponse(entry, { projectId: targetProjectId });
};

export const assertVersionSchemaCompatible = async ({
    projectId,
    ProjectVersionModel = ProjectVersion
}) => {
    const targetProjectId = toObjectIdIfValid(projectId);
    const unmigratedFlatDoc = await ProjectVersionModel.findOne(
        { projectId: targetProjectId, versions: { $exists: false } },
        { _id: 1 }
    ).lean();
    if (unmigratedFlatDoc) {
        throw new ValidationError(
            "project_versions contains unmigrated flat documents. Run scripts/migrateProjectVersions.js before updating GitHub.",
            409,
            "VERSION_SCHEMA_MIGRATION_REQUIRED"
        );
    }
};

export const reconcileVersionPersistence = async (params) =>
    createProjectVersion({ ...params, clearSourceUpdateLock: true });
