import mongoose from "mongoose";

import { DeletedProject } from "../models/deletedProject.model.js";
import { Project } from "../models/project.model.js";
import { ProjectVersion } from "../models/projectVersion.model.js";
import { ValidationError } from "../utils/fileValidator.js";

const toObjectIdIfValid = (id) => {
    if (id instanceof mongoose.Types.ObjectId) {
        return id;
    }
    if (typeof id === "string" && mongoose.isValidObjectId(id)) {
        return new mongoose.Types.ObjectId(id);
    }
    return id;
};

const extractGitHubSnapshot = (source) => {
    const gh = source && typeof source === "object" ? source : null;
    if (!gh) {
        return null;
    }
    const hasAny = Boolean(
        gh.repositoryId ||
        gh.owner ||
        gh.name ||
        gh.repositoryUrl ||
        gh.lastCommitSha
    );
    if (!hasAny) {
        return null;
    }
    return {
        repositoryId: Number.isInteger(gh.repositoryId) ? gh.repositoryId : null,
        owner: typeof gh.owner === "string" && gh.owner.trim() ? gh.owner.trim() : null,
        name: typeof gh.name === "string" && gh.name.trim() ? gh.name.trim() : null,
        repositoryUrl:
            typeof gh.repositoryUrl === "string" && gh.repositoryUrl.trim()
                ? gh.repositoryUrl.trim()
                : null,
        defaultBranch:
            typeof gh.defaultBranch === "string" && gh.defaultBranch.trim()
                ? gh.defaultBranch.trim()
                : null,
        lastCommitSha:
            typeof gh.lastCommitSha === "string" && gh.lastCommitSha.trim()
                ? gh.lastCommitSha.trim()
                : null
    };
};

const extractRenderSnapshot = (source) => {
    const r = source && typeof source === "object" ? source : null;
    if (!r || (!r.serviceId && !r.serviceName && !r.liveUrl)) {
        return null;
    }
    return {
        serviceId: typeof r.serviceId === "string" && r.serviceId.trim() ? r.serviceId.trim() : null,
        serviceName:
            typeof r.serviceName === "string" && r.serviceName.trim()
                ? r.serviceName.trim()
                : null,
        liveUrl: typeof r.liveUrl === "string" && r.liveUrl.trim() ? r.liveUrl.trim() : null
    };
};

const extractCloudflareSnapshot = (source) => {
    const cf = source && typeof source === "object" ? source : null;
    if (!cf || (!cf.projectId && !cf.projectName && !cf.liveUrl)) {
        return null;
    }
    return {
        projectId: typeof cf.projectId === "string" && cf.projectId.trim() ? cf.projectId.trim() : null,
        projectName:
            typeof cf.projectName === "string" && cf.projectName.trim()
                ? cf.projectName.trim()
                : null,
        liveUrl: typeof cf.liveUrl === "string" && cf.liveUrl.trim() ? cf.liveUrl.trim() : null
    };
};

/**
 * Builds a safe, credential-free historical snapshot for deleted_projects.
 * Prefers durably preserved resourceSnapshot fields captured before external
 * provider metadata was cleared from the live Project document.
 */
export const createDeletedProjectSnapshot = ({
    project,
    deletedBy = null,
    deletionType = "workspace_only",
    cleanupResults = {},
    cleanupStatus = "completed",
    lastCleanupError = null,
    versionSummary = null,
    deletedAt = new Date()
}) => {
    if (!project || !project._id) {
        throw new ValidationError(
            "Valid project document is required to build deletion snapshot.",
            400,
            "INVALID_PROJECT_SNAPSHOT"
        );
    }

    const storedSnapshot = project.deletion && project.deletion.archivedSnapshot
        ? project.deletion.archivedSnapshot
        : null;

    const githubSnapshot =
        extractGitHubSnapshot(storedSnapshot?.github) ||
        extractGitHubSnapshot(project.github);

    const renderSnapshot =
        extractRenderSnapshot(storedSnapshot?.providers?.render) ||
        extractRenderSnapshot(project.providers?.render);

    const cloudflareSnapshot =
        extractCloudflareSnapshot(storedSnapshot?.providers?.cloudflare) ||
        extractCloudflareSnapshot(project.providers?.cloudflare);

    return {
        originalProjectId: toObjectIdIfValid(project._id),
        userId: toObjectIdIfValid(project.userId),
        name: project.name,
        slug: project.slug,
        description: project.description ?? null,
        visibility: project.visibility || "private",
        detectedFramework: project.detectedFramework ?? null,
        language: project.language ?? null,
        projectType: project.projectType ?? null,
        githubSnapshot,
        providerSnapshots: {
            render: renderSnapshot,
            cloudflare: cloudflareSnapshot
        },
        deletionType,
        deletedBy: deletedBy ? toObjectIdIfValid(deletedBy) : toObjectIdIfValid(project.userId),
        deletedAt: deletedAt instanceof Date ? deletedAt : new Date(deletedAt),
        originalCreatedAt: project.createdAt ?? null,
        originalUpdatedAt: project.updatedAt ?? null,
        cleanupStatus,
        renderCleanupStatus: cleanupResults.render || project.deletion?.renderCleanupStatus || "not_requested",
        cloudflareCleanupStatus: cleanupResults.cloudflare || project.deletion?.cloudflareCleanupStatus || "not_requested",
        githubCleanupStatus: cleanupResults.github || project.deletion?.githubCleanupStatus || "not_requested",
        cleanupCompletedAt: deletedAt instanceof Date ? deletedAt : new Date(deletedAt),
        lastCleanupError:
            typeof lastCleanupError === "string" && lastCleanupError.trim()
                ? lastCleanupError.trim().slice(0, 500)
                : null,
        versionSummary: versionSummary || null
    };
};

const isTransactionUnsupportedError = (error) => {
    const msg = String(error?.message || "");
    return (
        error?.code === 20 ||
        /transaction numbers are only allowed on a replica set|transactions are not supported/i.test(msg)
    );
};

/**
 * Atomically archives a project into deleted_projects and removes the single
 * matching document from projects using a MongoDB transaction.
 * Never removes the original document before verifying the archival record.
 */
export const archiveDeletedProject = async ({
    projectId,
    userId,
    role = "client",
    deletionType = "workspace_only",
    cleanupResults = {},
    cleanupStatus = "completed",
    lastCleanupError = null,
    operationId = null,
    deletedAt = new Date(),
    ProjectModel = Project,
    ProjectVersionModel = ProjectVersion,
    DeletedProjectModel = DeletedProject,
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
                "MongoDB transactions are required for safe project archival. Configure a replica set (e.g., MongoDB Atlas).",
                503,
                "TRANSACTIONS_UNSUPPORTED"
            );
        }
        throw error;
    }

    let archivedRecord = null;
    let deletedCount = 0;
    let versionHistoryDeletedCount = 0;

    try {
        await session.withTransaction(async () => {
            const filter = role === "admin"
                ? { _id: targetProjectId }
                : { _id: targetProjectId, userId: ownerObjectId };

            if (operationId) {
                filter["deletion.operationId"] = operationId;
            }

            const project = await ProjectModel.findOne(filter).session(session).lean();
            if (!project) {
                // Reconcile if a previous retry already finalized archival
                const existingArchive = await DeletedProjectModel.findOne({
                    originalProjectId: targetProjectId
                }).session(session).lean();

                if (existingArchive) {
                    if (role !== "admin" && String(existingArchive.userId) !== String(userId)) {
                        throw new ValidationError(
                            "You do not have permission to access this project.",
                            403,
                            "PROJECT_ACCESS_DENIED"
                        );
                    }
                    archivedRecord = existingArchive;
                    deletedCount = 0;
                    return;
                }

                throw new ValidationError(
                    "Project not found or deletion state changed before archival.",
                    409,
                    "PROJECT_ARCHIVAL_CONFLICT"
                );
            }

            // Retrieve matching project_versions parent document(s) inside the same transaction
            const versionDocs = await ProjectVersionModel.find(
                { projectId: targetProjectId },
                {
                    _id: 1,
                    projectId: 1,
                    userId: 1,
                    totalVersions: 1,
                    latestVersionNumber: 1,
                    versions: { $slice: -1 }
                }
            )
                .session(session)
                .lean();

            // Safety check: stop on unexpected duplicate parent documents or ownership mismatch
            let versionSummary = null;
            let versionDocToDelete = null;
            if (Array.isArray(versionDocs) && versionDocs.length > 0) {
                if (versionDocs.length > 1) {
                    throw new ValidationError(
                        "Multiple version history documents found for this project. Aborting deletion to prevent ambiguous cleanup.",
                        409,
                        "AMBIGUOUS_VERSION_HISTORY"
                    );
                }
                const vDoc = versionDocs[0];
                if (role !== "admin" && String(vDoc.userId) !== String(project.userId)) {
                    throw new ValidationError(
                        "Version history ownership mismatch. Aborting deletion.",
                        403,
                        "VERSION_HISTORY_OWNERSHIP_MISMATCH"
                    );
                }
                const lastEntry = Array.isArray(vDoc.versions) && vDoc.versions.length > 0
                    ? vDoc.versions[vDoc.versions.length - 1]
                    : null;
                versionSummary = {
                    totalVersions: Number.isInteger(vDoc.totalVersions)
                        ? vDoc.totalVersions
                        : (vDoc.latestVersionNumber || 0),
                    latestVersionNumber: Number.isInteger(vDoc.latestVersionNumber)
                        ? vDoc.latestVersionNumber
                        : 0,
                    latestVersionCreatedAt: lastEntry?.createdAt ?? null,
                    versionHistoryRemovedAt: deletedAt instanceof Date ? deletedAt : new Date(deletedAt)
                };
                versionDocToDelete = vDoc;
            }

            const snapshot = createDeletedProjectSnapshot({
                project,
                deletedBy: userId,
                deletionType,
                cleanupResults,
                cleanupStatus,
                lastCleanupError,
                versionSummary,
                deletedAt
            });

            // Reconcile / upsert archival record keyed uniquely by originalProjectId
            archivedRecord = await DeletedProjectModel.findOneAndUpdate(
                { originalProjectId: targetProjectId },
                { $setOnInsert: snapshot },
                { upsert: true, returnDocument: "after", runValidators: true, session }
            ).lean();

            if (!archivedRecord || !archivedRecord._id) {
                throw new ValidationError(
                    "Failed to verify deleted project archival record.",
                    500,
                    "ARCHIVAL_VERIFICATION_FAILED"
                );
            }

            // Cascade delete the complete project_versions parent document (and embedded versions[])
            if (versionDocToDelete) {
                const versionDeleteResult = await ProjectVersionModel.deleteOne(
                    {
                        _id: versionDocToDelete._id,
                        projectId: targetProjectId,
                        ...(role === "admin" ? {} : { userId: toObjectIdIfValid(project.userId) })
                    },
                    { session }
                );
                versionHistoryDeletedCount = versionDeleteResult ? versionDeleteResult.deletedCount : 0;
                if (versionHistoryDeletedCount !== 1) {
                    throw new ValidationError(
                        "Expected exactly one version history document to be removed during project deletion.",
                        409,
                        "VERSION_HISTORY_DELETE_MISMATCH"
                    );
                }
            }

            const deleteFilter = role === "admin"
                ? { _id: targetProjectId }
                : { _id: targetProjectId, userId: ownerObjectId };

            if (operationId) {
                deleteFilter["deletion.operationId"] = operationId;
            }

            const deleteResult = await ProjectModel.deleteOne(deleteFilter, { session });
            deletedCount = deleteResult ? deleteResult.deletedCount : 0;

            if (deletedCount !== 1) {
                throw new ValidationError(
                    "Expected exactly one project document to be removed during archival.",
                    409,
                    "ARCHIVAL_DELETE_COUNT_MISMATCH"
                );
            }
        });

        return {
            archived: true,
            alreadyArchived: deletedCount === 0,
            deletedCount,
            versionHistoryDeletedCount,
            record: archivedRecord
        };
    } catch (error) {
        if (isTransactionUnsupportedError(error)) {
            throw new ValidationError(
                "MongoDB transactions are required for safe project archival. Configure a replica set (e.g., MongoDB Atlas).",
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
 * Retrieves an archived deletion record by originalProjectId with ownership check.
 */
export const getDeletedProjectByOriginalId = async ({
    originalProjectId,
    userId,
    role = "client",
    DeletedProjectModel = DeletedProject
}) => {
    const targetId = toObjectIdIfValid(originalProjectId);
    const doc = await DeletedProjectModel.findOne({
        originalProjectId: targetId
    }).lean();

    if (!doc) {
        return null;
    }

    if (role !== "admin" && String(doc.userId) !== String(userId)) {
        return null;
    }

    return doc;
};
