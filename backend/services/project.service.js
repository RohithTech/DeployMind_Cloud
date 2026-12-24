import crypto from "node:crypto";
import mongoose from "mongoose";

import {
    Project,
    NON_DELETED_PROJECT_STATUSES,
    PACKAGE_MANAGERS,
    normalizeProjectSlug
} from "../models/project.model.js";
import {
    archiveDeletedProject,
    getDeletedProjectByOriginalId
} from "./deletedProject.service.js";
import { ValidationError } from "../utils/fileValidator.js";
import {
    escapeRegexLiteral,
    formatProjectResponse,
    isValidProjectObjectId,
    validateCreateProjectInput,
    validateListProjectsQuery,
    validateProjectIdOrThrow,
    validateUpdateProjectInput
} from "../utils/projectValidation.utils.js";

const buildDuplicateKeyError = (error) => {
    const keyPattern = (error && error.keyPattern) || {};
    const keyValue = (error && error.keyValue) || {};
    const keys = Object.keys(keyPattern).length > 0 ? Object.keys(keyPattern) : Object.keys(keyValue);

    if (keys.includes("github.repositoryId")) {
        return new ValidationError(
            "This GitHub repository is already linked to another project.",
            409,
            "DUPLICATE_GITHUB_REPOSITORY"
        );
    }

    if (keys.includes("providers.render.serviceId")) {
        return new ValidationError(
            "This Render service is already linked to another project.",
            409,
            "DUPLICATE_RENDER_SERVICE"
        );
    }

    if (
        keys.includes("providers.cloudflare.projectName") ||
        keys.includes("providers.cloudflare.projectId")
    ) {
        return new ValidationError(
            "This Cloudflare Pages project is already linked to another project.",
            409,
            "DUPLICATE_CLOUDFLARE_PROJECT"
        );
    }

    if (keys.includes("slug") || (keys.includes("userId") && keys.includes("slug"))) {
        return new ValidationError(
            "An active project with the same name/slug already exists in your account.",
            409,
            "DUPLICATE_PROJECT_SLUG"
        );
    }

    return new ValidationError(
        "A project with conflicting unique identifiers already exists.",
        409,
        "DUPLICATE_PROJECT_RESOURCE"
    );
};

const isDuplicateKeyError = (error) =>
    Boolean(error && (error.code === 11000 || (error.cause && error.cause.code === 11000)));

const sanitizeDiagnosticMessage = (rawMessage) => {
    if (typeof rawMessage !== "string" || !rawMessage.trim()) {
        return "Unknown database error";
    }
    return rawMessage
        .replace(/mongodb(\+srv)?:\/\/[^\s"'<>]+/gi, "mongodb://[REDACTED]")
        .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
        .replace(/\b(?:gh[pousr]_|github_pat_|rnd_|AKIA|sk_live_|sk-proj-)[A-Za-z0-9_-]+\b/g, "[REDACTED]")
        .slice(0, 500);
};

const describePayloadTypes = (payload = {}) => {
    const summary = {};
    for (const [key, value] of Object.entries(payload)) {
        if (value === null) {
            summary[key] = "null";
        } else if (Array.isArray(value)) {
            summary[key] = "array";
        } else {
            summary[key] = typeof value;
        }
    }
    return summary;
};

const logPersistenceFailure = ({
    fnName,
    operation = "findOneAndUpdate",
    error = null,
    projectId = null,
    repositoryId = null,
    serviceId = null,
    cloudflareProjectName = null,
    docFound = null,
    filterKeys = [],
    updatePayload = null
}) => {
    const validationFields = error && error.errors && typeof error.errors === "object"
        ? Object.keys(error.errors)
        : [];
    const duplicateKeyFields = error && error.keyPattern && typeof error.keyPattern === "object"
        ? Object.keys(error.keyPattern)
        : [];

    console.error(`[ERROR] Project persistence failed (${fnName})`);
    console.error(`[ERROR] Operation: ${operation}`);
    if (projectId !== null) console.error(`[ERROR] Project ID: ${projectId}`);
    if (repositoryId !== null) console.error(`[ERROR] Repository ID: ${repositoryId}`);
    if (serviceId !== null) console.error(`[ERROR] Render Service ID: ${serviceId}`);
    if (cloudflareProjectName !== null) console.error(`[ERROR] Cloudflare Project: ${cloudflareProjectName}`);
    if (docFound !== null) console.error(`[ERROR] Matching document found: ${docFound}`);
    if (filterKeys.length > 0) console.error(`[ERROR] Filter keys: ${filterKeys.join(", ")}`);
    if (updatePayload) {
        console.error(`[ERROR] Update field types: ${JSON.stringify(describePayloadTypes(updatePayload))}`);
    }
    if (error) {
        console.error(`[ERROR] Error name: ${error.name || "Error"}`);
        console.error(`[ERROR] MongoDB code: ${error.code !== undefined ? error.code : "N/A"}`);
        console.error(`[ERROR] Reason: ${sanitizeDiagnosticMessage(error.message)}`);
        if (validationFields.length > 0) {
            console.error(`[ERROR] Failed field(s): ${validationFields.join(", ")}`);
        }
        if (duplicateKeyFields.length > 0) {
            console.error(`[ERROR] Duplicate index field(s): ${duplicateKeyFields.join(", ")}`);
        }
    }
};

const isPlainObject = (value) =>
    Boolean(value && typeof value === "object" && !Array.isArray(value));

const buildSafeMetadataSetFields = (existingDoc, metadataFields) => {
    const safeFields = {};
    const buildConfigOverrides = {};

    for (const [key, value] of Object.entries(metadataFields)) {
        if (key.startsWith("buildConfig.")) {
            buildConfigOverrides[key.slice("buildConfig.".length)] = value;
        } else {
            safeFields[key] = value;
        }
    }

    if (Object.keys(buildConfigOverrides).length > 0) {
        if (isPlainObject(existingDoc && existingDoc.buildConfig)) {
            for (const [k, v] of Object.entries(buildConfigOverrides)) {
                safeFields[`buildConfig.${k}`] = v;
            }
        } else {
            safeFields.buildConfig = {
                buildCommand: null,
                installCommand: null,
                startCommand: null,
                outputDir: null,
                rootDirectory: null,
                packageManager: null,
                runtimeVersion: null,
                ...buildConfigOverrides
            };
        }
    }

    return safeFields;
};

const isSameUser = (docUserId, userId) => {
    if (!docUserId || !userId) {
        return false;
    }
    if (typeof docUserId.equals === "function") {
        return docUserId.equals(userId);
    }
    return String(docUserId) === String(userId);
};

const buildMetadataSetFields = ({ frameworkInfo = null, buildConfig = null } = {}) => {
    const setFields = {};

    if (frameworkInfo && typeof frameworkInfo === "object") {
        if (typeof frameworkInfo.framework === "string" && frameworkInfo.framework.trim()) {
            setFields.detectedFramework = frameworkInfo.framework.trim().slice(0, 100);
        }
        if (typeof frameworkInfo.programmingLanguage === "string" && frameworkInfo.programmingLanguage.trim()) {
            setFields.language = frameworkInfo.programmingLanguage.trim().slice(0, 60);
        }
        if (
            frameworkInfo.serviceType === "static_site" ||
            frameworkInfo.projectType === "static"
        ) {
            setFields.projectType = "static";
        } else if (
            ["ssr", "backend", "fullstack", "other"].includes(frameworkInfo.projectType)
        ) {
            setFields.projectType = frameworkInfo.projectType;
        }

        if (frameworkInfo.packageManager && PACKAGE_MANAGERS.includes(frameworkInfo.packageManager)) {
            setFields["buildConfig.packageManager"] = frameworkInfo.packageManager;
        }
        if (typeof frameworkInfo.buildCommand === "string") {
            setFields["buildConfig.buildCommand"] = frameworkInfo.buildCommand.trim() || null;
        }
        if (typeof frameworkInfo.installCommand === "string") {
            setFields["buildConfig.installCommand"] = frameworkInfo.installCommand.trim() || null;
        }
        if (typeof frameworkInfo.startCommand === "string") {
            setFields["buildConfig.startCommand"] = frameworkInfo.startCommand.trim() || null;
        }
        const outDir = frameworkInfo.outputDir !== undefined
            ? frameworkInfo.outputDir
            : frameworkInfo.publishPath;
        if (typeof outDir === "string") {
            setFields["buildConfig.outputDir"] = outDir.trim() || null;
        }
        const rootDir = frameworkInfo.rootDirectory !== undefined
            ? frameworkInfo.rootDirectory
            : frameworkInfo.rootDir;
        if (typeof rootDir === "string") {
            setFields["buildConfig.rootDirectory"] = rootDir.trim() || null;
        }
    }

    if (buildConfig && typeof buildConfig === "object") {
        for (const key of [
            "buildCommand",
            "installCommand",
            "startCommand",
            "outputDir",
            "rootDirectory",
            "packageManager",
            "runtimeVersion"
        ]) {
            if (buildConfig[key] !== undefined) {
                setFields[`buildConfig.${key}`] = buildConfig[key];
            }
        }
    }

    return setFields;
};

const toObjectIdIfValid = (id) => {
    if (id instanceof mongoose.Types.ObjectId) {
        return id;
    }
    if (isValidProjectObjectId(String(id))) {
        return new mongoose.Types.ObjectId(String(id));
    }
    return id;
};

const ensureValidAuthUser = (userId) => {
    if (!userId || !isValidProjectObjectId(String(userId))) {
        throw new ValidationError(
            "Valid authenticated user ID is required.",
            401,
            "AUTHENTICATION_REQUIRED"
        );
    }
    return String(userId);
};

export const createProjectService = (deps = {}) => {
    const ProjectModel = deps.ProjectModel || Project;

    const createProjectRecord = async ({ userId, input }) => {
        const ownerId = ensureValidAuthUser(userId);
        const validated = validateCreateProjectInput(input);

        const existing = await ProjectModel.findOne({
            userId: toObjectIdIfValid(ownerId),
            slug: validated.slug,
            status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
        }).lean();

        if (existing) {
            throw new ValidationError(
                `An active project with slug "${validated.slug}" already exists.`,
                409,
                "DUPLICATE_PROJECT_SLUG"
            );
        }

        try {
            const created = await ProjectModel.create({
                userId: toObjectIdIfValid(ownerId),
                name: validated.name,
                slug: validated.slug,
                description: validated.description !== undefined ? validated.description : null,
                visibility: validated.visibility || "private",
                detectedFramework: validated.detectedFramework !== undefined ? validated.detectedFramework : null,
                language: validated.language !== undefined ? validated.language : null,
                projectType: validated.projectType !== undefined ? validated.projectType : null,
                buildConfig: validated.buildConfig || {},
                github: null,
                providers: { render: null, cloudflare: null },
                status: "active",
                deletedAt: null
            });

            return formatProjectResponse(created);
        } catch (error) {
            if (isDuplicateKeyError(error)) {
                throw buildDuplicateKeyError(error);
            }
            throw error;
        }
    };

    const listUserProjects = async ({ userId, query = {} }) => {
        const ownerId = ensureValidAuthUser(userId);
        const parsed = validateListProjectsQuery(query);

        const nonArchivedStatuses = NON_DELETED_PROJECT_STATUSES.filter((s) => s !== "archived");
        let statusFilter;
        if (parsed.status) {
            statusFilter = parsed.status;
        } else if (parsed.archived === true) {
            statusFilter = "archived";
        } else if (parsed.archived === false) {
            statusFilter = { $in: nonArchivedStatuses };
        } else {
            statusFilter = { $in: [...NON_DELETED_PROJECT_STATUSES] };
        }

        const filter = {
            userId: toObjectIdIfValid(ownerId),
            status: statusFilter
        };

        if (parsed.search) {
            const regex = new RegExp(escapeRegexLiteral(parsed.search), "i");
            filter.$or = [{ name: regex }, { slug: regex }];
        }

        if (parsed.framework) {
            filter.detectedFramework = new RegExp(`^${escapeRegexLiteral(parsed.framework)}$`, "i");
        }

        const sortDirection = parsed.sortOrder === "asc" ? 1 : -1;
        const sort = parsed.pinFirst !== false
            ? { isPinned: -1, pinnedAt: -1, [parsed.sortBy]: sortDirection, _id: -1 }
            : { [parsed.sortBy]: sortDirection, _id: -1 };
        const skip = (parsed.page - 1) * parsed.limit;

        const baseUserFilter = { userId: toObjectIdIfValid(ownerId) };
        const [docs, total, activeCount, archivedCount] = await Promise.all([
            ProjectModel.find(filter).sort(sort).skip(skip).limit(parsed.limit).lean(),
            ProjectModel.countDocuments(filter),
            ProjectModel.countDocuments({ ...baseUserFilter, status: { $in: nonArchivedStatuses } }),
            ProjectModel.countDocuments({ ...baseUserFilter, status: "archived" })
        ]);

        const totalPages = total === 0 ? 0 : Math.ceil(total / parsed.limit);

        return {
            projects: docs.map(formatProjectResponse),
            pagination: {
                page: parsed.page,
                limit: parsed.limit,
                total,
                totalPages,
                hasNextPage: parsed.page < totalPages,
                hasPrevPage: parsed.page > 1
            },
            counts: {
                active: activeCount,
                archived: archivedCount
            }
        };
    };

    const getProjectByIdForUser = async ({ projectId, userId, role = "client" }) => {
        validateProjectIdOrThrow(projectId);
        const ownerId = ensureValidAuthUser(userId);

        const doc = await ProjectModel.findOne({
            _id: toObjectIdIfValid(projectId),
            status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
        }).lean();

        if (!doc) {
            throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }

        if (role !== "admin" && !isSameUser(doc.userId, ownerId)) {
            throw new ValidationError(
                "You do not have permission to access this project.",
                403,
                "PROJECT_ACCESS_DENIED"
            );
        }

        return formatProjectResponse(doc);
    };

    const updateProjectForUser = async ({ projectId, userId, role = "client", updates }) => {
        validateProjectIdOrThrow(projectId);
        const ownerId = ensureValidAuthUser(userId);
        const validated = validateUpdateProjectInput(updates);

        const existing = await ProjectModel.findOne({
            _id: toObjectIdIfValid(projectId),
            status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
        }).lean();

        if (!existing) {
            throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }

        if (role !== "admin" && !isSameUser(existing.userId, ownerId)) {
            throw new ValidationError(
                "You do not have permission to update this project.",
                403,
                "PROJECT_ACCESS_DENIED"
            );
        }

        if (existing.status === "archived") {
            throw new ValidationError(
                "Archived projects cannot be edited. Restore the project first.",
                409,
                "PROJECT_ARCHIVED"
            );
        }

        if (isDeletionLockActive(existing.deletion)) {
            throw new ValidationError(
                "Cannot edit this project while deletion cleanup is in progress.",
                409,
                "PROJECT_DELETION_IN_PROGRESS"
            );
        }

        if (
            existing.sourceUpdate &&
            (["processing", "db_pending"].includes(existing.sourceUpdate.status) ||
                Boolean(existing.sourceUpdate.pendingCommitSha))
        ) {
            throw new ValidationError(
                "Cannot edit this project while a version update is in progress or pending recovery.",
                409,
                "SOURCE_UPDATE_IN_PROGRESS"
            );
        }

        if (validated.slug && validated.slug !== existing.slug) {
            const conflict = await ProjectModel.findOne({
                _id: { $ne: existing._id },
                userId: existing.userId,
                slug: validated.slug,
                status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
            }).lean();

            if (conflict) {
                throw new ValidationError(
                    `An active project with slug "${validated.slug}" already exists.`,
                    409,
                    "DUPLICATE_PROJECT_SLUG"
                );
            }
        }

        const setFields = {};
        for (const field of ["name", "slug", "description", "visibility", "detectedFramework", "language", "projectType"]) {
            if (validated[field] !== undefined) {
                setFields[field] = validated[field];
            }
        }

        if (validated.buildConfig === null) {
            setFields.buildConfig = {};
        } else if (validated.buildConfig && typeof validated.buildConfig === "object") {
            if (isPlainObject(existing.buildConfig)) {
                for (const [k, v] of Object.entries(validated.buildConfig)) {
                    setFields[`buildConfig.${k}`] = v;
                }
            } else {
                setFields.buildConfig = {
                    buildCommand: null,
                    installCommand: null,
                    startCommand: null,
                    outputDir: null,
                    rootDirectory: null,
                    packageManager: null,
                    runtimeVersion: null,
                    ...validated.buildConfig
                };
            }
        }

        const ownershipFilter = role === "admin"
            ? { _id: toObjectIdIfValid(projectId), status: { $in: [...NON_DELETED_PROJECT_STATUSES] } }
            : {
                _id: toObjectIdIfValid(projectId),
                userId: toObjectIdIfValid(ownerId),
                status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
            };

        try {
            const updated = await ProjectModel.findOneAndUpdate(
                ownershipFilter,
                { $set: setFields },
                { returnDocument: "after", runValidators: true }
            ).lean();

            if (!updated) {
                throw new ValidationError("Project not found or no longer accessible.", 404, "PROJECT_NOT_FOUND");
            }

            return formatProjectResponse(updated);
        } catch (error) {
            if (isDuplicateKeyError(error)) {
                throw buildDuplicateKeyError(error);
            }
            throw error;
        }
    };

    const isDeletionLockActive = (deletion, now = new Date()) => {
        if (!deletion || deletion.cleanupStatus !== "processing") {
            return false;
        }
        // Safe expiring lease: if lockExpiresAt passed (e.g., after crash/restart), allow safe recovery
        if (deletion.lockExpiresAt) {
            return new Date(deletion.lockExpiresAt).getTime() > now.getTime();
        }
        return true;
    };

    const buildSafeResourceSnapshot = (project) => {
        const existingSnap = project.deletion && project.deletion.archivedSnapshot
            ? project.deletion.archivedSnapshot
            : null;
        if (existingSnap && (existingSnap.github || existingSnap.providers)) {
            return existingSnap;
        }
        return {
            github: project.github
                ? {
                    repositoryId: project.github.repositoryId ?? null,
                    owner: project.github.owner ?? null,
                    name: project.github.name ?? null,
                    repositoryUrl: project.github.repositoryUrl ?? null,
                    defaultBranch: project.github.defaultBranch ?? null,
                    lastCommitSha: project.github.lastCommitSha ?? null
                }
                : null,
            providers: {
                render: project.providers?.render
                    ? {
                        serviceId: project.providers.render.serviceId ?? null,
                        serviceName: project.providers.render.serviceName ?? null,
                        liveUrl: project.providers.render.liveUrl ?? null
                    }
                    : null,
                cloudflare: project.providers?.cloudflare
                    ? {
                        projectId: project.providers.cloudflare.projectId ?? null,
                        projectName: project.providers.cloudflare.projectName ?? null,
                        liveUrl: project.providers.cloudflare.liveUrl ?? null
                    }
                    : null
            }
        };
    };

    const DELETION_LOCK_LEASE_MS = 5 * 60 * 1000; // 5-minute expiring lease

    const UNRESOLVED_CLEANUP_STATUSES = new Set([
        "processing",
        "partially_completed",
        "failed",
        "uncertain"
    ]);

    const archiveProjectForUser = async () => {
        // Creating new archived projects is retired in Phase 9F.9E (replaced by Pin/Unpin).
        // Existing legacy archived records remain accessible for restore or deletion.
        throw new ValidationError(
            "Archiving new projects has been retired. Use Pin to organize important projects instead.",
            410,
            "ARCHIVE_DISABLED"
        );
    };

    const pinProjectForUser = async ({ projectId, userId, role = "client" }) => {
        validateProjectIdOrThrow(projectId);
        const ownerId = ensureValidAuthUser(userId);
        const now = new Date();

        const existing = await ProjectModel.findOne({
            _id: toObjectIdIfValid(projectId),
            status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
        }).lean();

        if (!existing) {
            throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }

        if (role !== "admin" && !isSameUser(existing.userId, ownerId)) {
            throw new ValidationError(
                "You do not have permission to pin this project.",
                403,
                "PROJECT_ACCESS_DENIED"
            );
        }

        if (existing.status === "archived") {
            throw new ValidationError(
                "Archived projects cannot be pinned. Restore the project first.",
                409,
                "PROJECT_ARCHIVED"
            );
        }

        if (isDeletionLockActive(existing.deletion, now)) {
            throw new ValidationError(
                "Cannot pin this project while deletion cleanup is in progress.",
                409,
                "PROJECT_DELETION_IN_PROGRESS"
            );
        }

        // Idempotent: avoid overwriting pinnedAt on repeated pin requests
        if (existing.isPinned) {
            return formatProjectResponse(existing);
        }

        const updated = await ProjectModel.findOneAndUpdate(
            {
                _id: toObjectIdIfValid(projectId),
                ...(role === "admin" ? {} : { userId: toObjectIdIfValid(ownerId) }),
                status: { $in: NON_DELETED_PROJECT_STATUSES.filter((s) => s !== "archived") },
                "deletion.cleanupStatus": { $ne: "processing" }
            },
            {
                $set: {
                    isPinned: true,
                    pinnedAt: now
                }
            },
            { returnDocument: "after", timestamps: false }
        ).lean();

        if (!updated) {
            throw new ValidationError(
                "Project state changed before pinning could complete.",
                409,
                "PROJECT_PIN_CONFLICT"
            );
        }

        return formatProjectResponse(updated);
    };

    const unpinProjectForUser = async ({ projectId, userId, role = "client" }) => {
        validateProjectIdOrThrow(projectId);
        const ownerId = ensureValidAuthUser(userId);
        const now = new Date();

        const existing = await ProjectModel.findOne({
            _id: toObjectIdIfValid(projectId),
            status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
        }).lean();

        if (!existing) {
            throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }

        if (role !== "admin" && !isSameUser(existing.userId, ownerId)) {
            throw new ValidationError(
                "You do not have permission to unpin this project.",
                403,
                "PROJECT_ACCESS_DENIED"
            );
        }

        if (existing.status === "archived") {
            throw new ValidationError(
                "Archived projects cannot be modified. Restore the project first.",
                409,
                "PROJECT_ARCHIVED"
            );
        }

        if (isDeletionLockActive(existing.deletion, now)) {
            throw new ValidationError(
                "Cannot unpin this project while deletion cleanup is in progress.",
                409,
                "PROJECT_DELETION_IN_PROGRESS"
            );
        }

        if (!existing.isPinned) {
            return formatProjectResponse(existing);
        }

        const updated = await ProjectModel.findOneAndUpdate(
            {
                _id: toObjectIdIfValid(projectId),
                ...(role === "admin" ? {} : { userId: toObjectIdIfValid(ownerId) }),
                status: { $in: NON_DELETED_PROJECT_STATUSES.filter((s) => s !== "archived") },
                "deletion.cleanupStatus": { $ne: "processing" }
            },
            {
                $set: {
                    isPinned: false,
                    pinnedAt: null
                }
            },
            { returnDocument: "after", timestamps: false }
        ).lean();

        if (!updated) {
            throw new ValidationError(
                "Project state changed before unpinning could complete.",
                409,
                "PROJECT_UNPIN_CONFLICT"
            );
        }

        return formatProjectResponse(updated);
    };

    const restoreProjectForUser = async ({ projectId, userId, role = "client" }) => {
        validateProjectIdOrThrow(projectId);
        const ownerId = ensureValidAuthUser(userId);
        const now = new Date();

        const existing = await ProjectModel.findOne({
            _id: toObjectIdIfValid(projectId),
            status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
        }).lean();

        if (!existing) {
            throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }

        if (role !== "admin" && !isSameUser(existing.userId, ownerId)) {
            throw new ValidationError(
                "You do not have permission to restore this project.",
                403,
                "PROJECT_ACCESS_DENIED"
            );
        }

        if (existing.status !== "archived") {
            throw new ValidationError(
                "Only archived projects can be restored.",
                409,
                "PROJECT_NOT_ARCHIVED"
            );
        }

        const cleanupStatus = existing.deletion?.cleanupStatus || "idle";
        if (isDeletionLockActive(existing.deletion, now) || UNRESOLVED_CLEANUP_STATUSES.has(cleanupStatus)) {
            throw new ValidationError(
                "Cannot restore this project while deletion cleanup is in progress or unresolved.",
                409,
                "PROJECT_CLEANUP_PENDING"
            );
        }

        const slugConflict = await ProjectModel.findOne({
            _id: { $ne: existing._id },
            userId: existing.userId,
            slug: existing.slug,
            status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
        }).lean();

        if (slugConflict) {
            throw new ValidationError(
                `Another active project with slug "${existing.slug}" already exists.`,
                409,
                "DUPLICATE_PROJECT_SLUG"
            );
        }

        const atomicFilter = {
            _id: toObjectIdIfValid(projectId),
            ...(role === "admin" ? {} : { userId: toObjectIdIfValid(ownerId) }),
            status: "archived",
            $or: [
                { "deletion.cleanupStatus": { $nin: [...UNRESOLVED_CLEANUP_STATUSES] } },
                { "deletion.cleanupStatus": { $exists: false } },
                { "deletion.cleanupStatus": null }
            ]
        };

        const updated = await ProjectModel.findOneAndUpdate(
            atomicFilter,
            {
                $set: {
                    status: "active",
                    archivedAt: null,
                    archivedBy: null
                }
            },
            { returnDocument: "after", runValidators: true }
        ).lean();

        if (!updated) {
            throw new ValidationError(
                "Project state changed before restoring could complete. Please refresh and try again.",
                409,
                "PROJECT_RESTORE_CONFLICT"
            );
        }

        return formatProjectResponse(updated);
    };

    const softDeleteProjectForUser = async ({ projectId, userId, role = "client" }) => {
        validateProjectIdOrThrow(projectId);
        const ownerId = ensureValidAuthUser(userId);
        const now = new Date();

        const existing = await ProjectModel.findOne({
            _id: toObjectIdIfValid(projectId),
            status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
        }).lean();

        if (!existing) {
            const archived = await getDeletedProjectByOriginalId({
                originalProjectId: projectId,
                userId: ownerId,
                role
            });
            if (archived) {
                return {
                    id: String(archived.originalProjectId),
                    status: "deleted",
                    deletedAt: archived.deletedAt,
                    archived: true
                };
            }
            throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }

        if (role !== "admin" && !isSameUser(existing.userId, ownerId)) {
            throw new ValidationError(
                "You do not have permission to delete this project.",
                403,
                "PROJECT_ACCESS_DENIED"
            );
        }

        if (isDeletionLockActive(existing.deletion, now)) {
            throw new ValidationError(
                "A deletion cleanup operation is already in progress for this project.",
                409,
                "PROJECT_DELETION_IN_PROGRESS"
            );
        }

        const operationId = crypto.randomUUID();
        const ownershipFilter = {
            _id: toObjectIdIfValid(projectId),
            ...(role === "admin" ? {} : { userId: toObjectIdIfValid(ownerId) }),
            status: { $in: [...NON_DELETED_PROJECT_STATUSES] },
            $or: [
                { "deletion.cleanupStatus": { $ne: "processing" } },
                { "deletion.lockExpiresAt": { $lte: now } },
                { "deletion.lockExpiresAt": null }
            ]
        };

        const resourceSnapshot = buildSafeResourceSnapshot(existing);
        const locked = await ProjectModel.findOneAndUpdate(
            ownershipFilter,
            {
                $set: {
                    "deletion.operationId": operationId,
                    "deletion.lockExpiresAt": new Date(now.getTime() + DELETION_LOCK_LEASE_MS),
                    "deletion.deletionRequestedAt": existing.deletion?.deletionRequestedAt || now,
                    "deletion.deletionRequestedBy": existing.deletion?.deletionRequestedBy || toObjectIdIfValid(ownerId),
                    "deletion.deletionType": "workspace_only",
                    "deletion.cleanupStatus": "processing",
                    "deletion.archivedSnapshot": resourceSnapshot
                }
            },
            { returnDocument: "after" }
        ).lean();

        if (!locked) {
            throw new ValidationError(
                "Project is currently being deleted or was already removed.",
                409,
                "PROJECT_DELETION_IN_PROGRESS"
            );
        }

        try {
            const archival = await archiveDeletedProject({
                projectId,
                userId: ownerId,
                role,
                deletionType: "workspace_only",
                cleanupStatus: "completed",
                operationId,
                deletedAt: now
            });

            return {
                id: String(archival.record?.originalProjectId || projectId),
                status: "deleted",
                deletedAt: archival.record?.deletedAt || now,
                archived: true
            };
        } catch (error) {
            await ProjectModel.findOneAndUpdate(
                { _id: toObjectIdIfValid(projectId), "deletion.operationId": operationId },
                {
                    $set: {
                        "deletion.cleanupStatus": "failed",
                        "deletion.lockExpiresAt": null,
                        "deletion.lastCleanupError": sanitizeDiagnosticMessage(error?.message || "Archival failed.")
                    }
                }
            ).catch(() => {});
            throw error;
        }
    };

    const isUncertainProviderError = (error) => {
        if (!error) return false;
        const code = String(error.code || "");
        return (
            error.status === 504 ||
            error.status === 503 ||
            /TIMEOUT|NETWORK_ERROR/i.test(code)
        );
    };

    const deleteProjectWithCleanup = async ({
        projectId,
        userId,
        role = "client",
        options = {},
        providerAdapters = {}
    }) => {
        validateProjectIdOrThrow(projectId);
        const ownerId = ensureValidAuthUser(userId);

        const deleteRender = Boolean(options.deleteRender);
        const deleteCloudflare = Boolean(options.deleteCloudflare);
        const deleteGithub = Boolean(options.deleteGithub);
        const abandonCleanup = Boolean(options.abandonCleanup);
        const confirmationName = typeof options.confirmationName === "string"
            ? options.confirmationName.trim()
            : null;
        const hasExternalDeletion = !abandonCleanup && (deleteRender || deleteCloudflare || deleteGithub);

        const existing = await ProjectModel.findOne({
            _id: toObjectIdIfValid(projectId),
            status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
        }).lean();

        if (!existing) {
            // Idempotent response if already archived by the same owner (never leak another user's history)
            const alreadyArchived = await getDeletedProjectByOriginalId({
                originalProjectId: projectId,
                userId: ownerId,
                role
            });
            if (alreadyArchived) {
                return {
                    success: true,
                    projectId: String(alreadyArchived.originalProjectId),
                    projectDeleted: true,
                    archived: true,
                    partialFailure: false,
                    cleanupStatus: alreadyArchived.cleanupStatus || "completed",
                    cleanup: {
                        render: alreadyArchived.renderCleanupStatus || "preserved",
                        cloudflare: alreadyArchived.cloudflareCleanupStatus || "preserved",
                        github: alreadyArchived.githubCleanupStatus || "preserved"
                    },
                    errors: {},
                    message: "Project was already removed and archived in deletion history."
                };
            }
            throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }

        if (role !== "admin" && !isSameUser(existing.userId, ownerId)) {
            throw new ValidationError(
                "You do not have permission to delete this project.",
                403,
                "PROJECT_ACCESS_DENIED"
            );
        }

        // Exact stored name confirmation is mandatory on the backend for any external resource deletion
        if (hasExternalDeletion && confirmationName !== existing.name) {
            throw new ValidationError(
                "Confirmation name does not match the current project name.",
                400,
                "CONFIRMATION_NAME_MISMATCH"
            );
        }

        const lockNow = new Date();
        if (isDeletionLockActive(existing.deletion, lockNow)) {
            throw new ValidationError(
                "A deletion cleanup operation is already in progress for this project.",
                409,
                "PROJECT_DELETION_IN_PROGRESS"
            );
        }

        if (
            existing.sourceUpdate &&
            (["processing", "db_pending"].includes(existing.sourceUpdate.status) ||
                Boolean(existing.sourceUpdate.pendingCommitSha))
        ) {
            throw new ValidationError(
                "Cannot delete this project while a version update is in progress or pending recovery.",
                409,
                "SOURCE_UPDATE_IN_PROGRESS"
            );
        }

        const operationId = crypto.randomUUID();
        const ownershipFilter = {
            _id: toObjectIdIfValid(projectId),
            ...(role === "admin" ? {} : { userId: toObjectIdIfValid(ownerId) }),
            status: { $in: [...NON_DELETED_PROJECT_STATUSES] },
            $or: [
                { "deletion.cleanupStatus": { $ne: "processing" } },
                { "deletion.lockExpiresAt": { $lte: lockNow } },
                { "deletion.lockExpiresAt": null }
            ]
        };

        const resourceSnapshot = buildSafeResourceSnapshot(existing);
        const deletionType = abandonCleanup
            ? "abandoned_cleanup"
            : hasExternalDeletion
                ? "full_cleanup"
                : "workspace_only";

        const prevDeletion = existing.deletion || {};
        const hasRenderLinked = Boolean(existing.providers?.render?.serviceId);
        const hasCloudflareLinked = Boolean(existing.providers?.cloudflare?.projectName);
        const hasGithubLinked = Boolean(
            existing.github?.repositoryId &&
            existing.github?.owner &&
            existing.github?.name
        );

        const isAlreadyCleaned = (statusValue) =>
            statusValue === "deleted" || statusValue === "already_deleted";

        // Workspace-only soft deletion or explicit abandonCleanup path
        if (!hasExternalDeletion) {
            const now = new Date();
            const resolvePreserved = (prevStatus, isLinked) => {
                if (isAlreadyCleaned(prevStatus)) return prevStatus;
                return isLinked ? "preserved" : "not_linked";
            };

            const finalRender = resolvePreserved(prevDeletion.renderCleanupStatus, hasRenderLinked);
            const finalCloudflare = resolvePreserved(prevDeletion.cloudflareCleanupStatus, hasCloudflareLinked);
            const finalGithub = resolvePreserved(prevDeletion.githubCleanupStatus, hasGithubLinked);

            const lockedForArchive = await ProjectModel.findOneAndUpdate(
                ownershipFilter,
                {
                    $set: {
                        "deletion.operationId": operationId,
                        "deletion.lockExpiresAt": new Date(now.getTime() + DELETION_LOCK_LEASE_MS),
                        "deletion.deletionRequestedAt": prevDeletion.deletionRequestedAt || now,
                        "deletion.deletionRequestedBy": prevDeletion.deletionRequestedBy || toObjectIdIfValid(ownerId),
                        "deletion.deletionType": deletionType,
                        "deletion.cleanupStatus": "processing",
                        "deletion.renderCleanupStatus": finalRender,
                        "deletion.cloudflareCleanupStatus": finalCloudflare,
                        "deletion.githubCleanupStatus": finalGithub,
                        "deletion.archivedSnapshot": resourceSnapshot,
                        "deletion.lastCleanupError": null
                    }
                },
                { returnDocument: "after", runValidators: true }
            ).lean();

            if (!lockedForArchive) {
                throw new ValidationError(
                    "Project is currently being deleted or was already removed.",
                    409,
                    "PROJECT_DELETION_IN_PROGRESS"
                );
            }

            try {
                await archiveDeletedProject({
                    projectId,
                    userId: ownerId,
                    role,
                    deletionType,
                    cleanupResults: {
                        render: finalRender,
                        cloudflare: finalCloudflare,
                        github: finalGithub
                    },
                    cleanupStatus: "completed",
                    lastCleanupError: null,
                    operationId,
                    deletedAt: now
                });
            } catch (error) {
                await ProjectModel.findOneAndUpdate(
                    { _id: toObjectIdIfValid(projectId), "deletion.operationId": operationId },
                    {
                        $set: {
                            "deletion.cleanupStatus": "failed",
                            "deletion.lockExpiresAt": null,
                            "deletion.lastCleanupError": sanitizeDiagnosticMessage(error?.message || "Archival failed.")
                        }
                    }
                ).catch(() => {});
                throw error;
            }

            return {
                success: true,
                projectId: String(existing._id),
                projectDeleted: true,
                archived: true,
                partialFailure: false,
                cleanupStatus: "completed",
                cleanup: {
                    render: finalRender,
                    cloudflare: finalCloudflare,
                    github: finalGithub
                },
                errors: {},
                message: abandonCleanup
                    ? "Remaining cleanup abandoned. Project archived in deletion history and removed from your DeployMind workspace; retained cloud resources were preserved."
                    : "Project archived in deletion history and removed from your DeployMind workspace."
            };
        }

        // Acquire atomic expiring-lease lock and persist durable snapshot before invoking external APIs
        const lockTime = new Date();
        const lockedDoc = await ProjectModel.findOneAndUpdate(
            ownershipFilter,
            {
                $set: {
                    "deletion.operationId": operationId,
                    "deletion.lockExpiresAt": new Date(lockTime.getTime() + DELETION_LOCK_LEASE_MS),
                    "deletion.deletionRequestedAt": prevDeletion.deletionRequestedAt || lockTime,
                    "deletion.deletionRequestedBy": prevDeletion.deletionRequestedBy || toObjectIdIfValid(ownerId),
                    "deletion.deletionType": deletionType,
                    "deletion.cleanupStatus": "processing",
                    "deletion.archivedSnapshot": resourceSnapshot,
                    "deletion.lastCleanupError": null
                }
            },
            { returnDocument: "after" }
        ).lean();

        if (!lockedDoc) {
            throw new ValidationError(
                "A deletion cleanup operation is already in progress for this project.",
                409,
                "PROJECT_DELETION_IN_PROGRESS"
            );
        }

        const results = {
            render: isAlreadyCleaned(prevDeletion.renderCleanupStatus)
                ? prevDeletion.renderCleanupStatus
                : hasRenderLinked
                    ? (deleteRender ? "pending" : "preserved")
                    : "not_linked",
            cloudflare: isAlreadyCleaned(prevDeletion.cloudflareCleanupStatus)
                ? prevDeletion.cloudflareCleanupStatus
                : hasCloudflareLinked
                    ? (deleteCloudflare ? "pending" : "preserved")
                    : "not_linked",
            github: isAlreadyCleaned(prevDeletion.githubCleanupStatus)
                ? prevDeletion.githubCleanupStatus
                : hasGithubLinked
                    ? (deleteGithub ? "pending" : "preserved")
                    : "not_linked"
        };

        const errors = {};
        const clearedFields = {};

        // 1. Render cleanup (if selected, linked, and not already deleted)
        if (deleteRender && hasRenderLinked && !isAlreadyCleaned(prevDeletion.renderCleanupStatus)) {
            try {
                if (typeof providerAdapters.deleteRenderService !== "function") {
                    throw new ValidationError(
                        "Render deletion adapter is unavailable.",
                        500,
                        "RENDER_ADAPTER_UNAVAILABLE"
                    );
                }
                const outcome = await providerAdapters.deleteRenderService({
                    serviceId: existing.providers.render.serviceId,
                    expectedRepoUrl: existing.github?.repositoryUrl || null
                });
                results.render = outcome?.status === "already_deleted" ? "already_deleted" : "deleted";
                clearedFields["providers.render"] = null;
            } catch (error) {
                const uncertain = isUncertainProviderError(error);
                results.render = uncertain ? "uncertain" : "failed";
                errors.render = sanitizeDiagnosticMessage(error?.message || "Render service deletion failed.");
            }
        }

        // 2. Cloudflare Pages cleanup (if selected, linked, and not already deleted)
        if (deleteCloudflare && hasCloudflareLinked && !isAlreadyCleaned(prevDeletion.cloudflareCleanupStatus)) {
            try {
                if (typeof providerAdapters.deleteCloudflareProject !== "function") {
                    throw new ValidationError(
                        "Cloudflare deletion adapter is unavailable.",
                        500,
                        "CLOUDFLARE_ADAPTER_UNAVAILABLE"
                    );
                }
                const outcome = await providerAdapters.deleteCloudflareProject({
                    projectName: existing.providers.cloudflare.projectName,
                    expectedProjectId: existing.providers.cloudflare.projectId || null,
                    expectedRepoOwner: existing.github?.owner || null,
                    expectedRepoName: existing.github?.name || null
                });
                results.cloudflare = outcome?.status === "already_deleted" ? "already_deleted" : "deleted";
                clearedFields["providers.cloudflare"] = null;
            } catch (error) {
                const uncertain = isUncertainProviderError(error);
                results.cloudflare = uncertain ? "uncertain" : "failed";
                errors.cloudflare = sanitizeDiagnosticMessage(error?.message || "Cloudflare Pages deletion failed.");
            }
        }

        const cloudCleanupSucceeded =
            (!deleteRender || !hasRenderLinked || isAlreadyCleaned(results.render)) &&
            (!deleteCloudflare || !hasCloudflareLinked || isAlreadyCleaned(results.cloudflare));

        // 3. Optional GitHub repository deletion (ONLY after selected cloud resource cleanups succeed)
        if (deleteGithub && hasGithubLinked && !isAlreadyCleaned(prevDeletion.githubCleanupStatus)) {
            if (!cloudCleanupSucceeded) {
                results.github = "pending";
                errors.github = "Skipped until selected cloud resource cleanup succeeds.";
            } else {
                try {
                    if (typeof providerAdapters.deleteGitHubRepository !== "function") {
                        throw new ValidationError(
                            "GitHub deletion adapter is unavailable.",
                            500,
                            "GITHUB_ADAPTER_UNAVAILABLE"
                        );
                    }
                    const outcome = await providerAdapters.deleteGitHubRepository({
                        owner: existing.github.owner,
                        repoName: existing.github.name,
                        expectedRepositoryId: existing.github.repositoryId
                    });
                    results.github = outcome?.status === "already_deleted" ? "already_deleted" : "deleted";
                    clearedFields.github = null;
                } catch (error) {
                    const uncertain = isUncertainProviderError(error);
                    results.github = uncertain ? "uncertain" : "failed";
                    errors.github = sanitizeDiagnosticMessage(error?.message || "GitHub repository deletion failed.");
                }
            }
        }

        const allRequestedComplete =
            (!deleteRender || !hasRenderLinked || isAlreadyCleaned(results.render)) &&
            (!deleteCloudflare || !hasCloudflareLinked || isAlreadyCleaned(results.cloudflare)) &&
            (!deleteGithub || !hasGithubLinked || isAlreadyCleaned(results.github));

        const anyDeleted = ["render", "cloudflare", "github"].some((k) =>
            isAlreadyCleaned(results[k])
        );
        const anyUncertain = ["render", "cloudflare", "github"].some((k) =>
            results[k] === "uncertain"
        );

        let cleanupStatus;
        if (allRequestedComplete) {
            cleanupStatus = "completed";
        } else if (anyDeleted) {
            cleanupStatus = "partially_completed";
        } else if (anyUncertain) {
            cleanupStatus = "uncertain";
        } else {
            cleanupStatus = "failed";
        }

        const firstErrorMsg = Object.values(errors)[0] || null;
        const now = new Date();
        const updateSet = {
            ...clearedFields,
            "deletion.cleanupStatus": cleanupStatus,
            "deletion.renderCleanupStatus": results.render,
            "deletion.cloudflareCleanupStatus": results.cloudflare,
            "deletion.githubCleanupStatus": results.github,
            "deletion.lockExpiresAt": allRequestedComplete
                ? new Date(now.getTime() + DELETION_LOCK_LEASE_MS)
                : null,
            "deletion.lastCleanupError": firstErrorMsg ? String(firstErrorMsg).slice(0, 500) : null
        };

        await ProjectModel.findOneAndUpdate(
            { _id: toObjectIdIfValid(projectId), "deletion.operationId": operationId },
            { $set: updateSet },
            { returnDocument: "after" }
        ).lean();

        let archived = false;
        let projectDeleted = false;
        let finalCleanupStatus = cleanupStatus;
        let archivalErrorMsg = null;

        if (allRequestedComplete) {
            try {
                await archiveDeletedProject({
                    projectId,
                    userId: ownerId,
                    role,
                    deletionType,
                    cleanupResults: results,
                    cleanupStatus: "completed",
                    lastCleanupError: null,
                    operationId,
                    deletedAt: now
                });
                archived = true;
                projectDeleted = true;
                finalCleanupStatus = "completed";
            } catch (error) {
                archivalErrorMsg = sanitizeDiagnosticMessage(error?.message || "Database archival failed.");
                finalCleanupStatus = "partially_completed";
                await ProjectModel.findOneAndUpdate(
                    { _id: toObjectIdIfValid(projectId), "deletion.operationId": operationId },
                    {
                        $set: {
                            "deletion.cleanupStatus": "partially_completed",
                            "deletion.lockExpiresAt": null,
                            "deletion.lastCleanupError": archivalErrorMsg
                        }
                    }
                ).catch(() => {});
                errors.archival = archivalErrorMsg;
            }
        }

        const partialFailure = !projectDeleted && (anyDeleted || Boolean(archivalErrorMsg));

        return {
            success: projectDeleted,
            projectId: String(existing._id),
            projectDeleted,
            archived,
            partialFailure,
            cleanupStatus: finalCleanupStatus,
            cleanup: results,
            errors,
            message: projectDeleted
                ? "Selected resources were cleaned up, archived in deletion history, and removed from DeployMind."
                : archivalErrorMsg
                    ? "External cleanup succeeded, but moving the project to deletion history failed. Retry to finalize archival without repeating cloud deletions."
                    : partialFailure
                        ? "Some resources were removed, but one or more cleanup steps did not finish. Review the status below and retry the remaining steps."
                        : anyUncertain
                            ? "One or more deletion outcomes could not be confirmed due to a network or timeout issue. Refresh and verify before retrying."
                            : "Selected external resources could not be deleted. Your project has been kept so you can retry."
        };
    };

    const findProjectByGitHubRepoName = async ({ repoName, includeDeleted = false }) => {
        if (typeof repoName !== "string" || !repoName.trim()) {
            return null;
        }

        const filter = {
            "github.name": new RegExp(`^${escapeRegexLiteral(repoName.trim())}$`, "i")
        };
        if (!includeDeleted) {
            filter.status = { $in: [...NON_DELETED_PROJECT_STATUSES] };
        }

        return ProjectModel.findOne(filter).lean();
    };

    const findProjectByGitHubRepoId = async ({ repositoryId, includeDeleted = false }) => {
        if (!Number.isInteger(repositoryId) || repositoryId <= 0) {
            return null;
        }

        const filter = { "github.repositoryId": repositoryId };
        if (!includeDeleted) {
            filter.status = { $in: [...NON_DELETED_PROJECT_STATUSES] };
        }

        return ProjectModel.findOne(filter).lean();
    };

    const findProjectByRenderServiceId = async ({ serviceId, includeDeleted = false }) => {
        if (typeof serviceId !== "string" || !serviceId.trim()) {
            return null;
        }

        const filter = { "providers.render.serviceId": serviceId.trim() };
        if (!includeDeleted) {
            filter.status = { $in: [...NON_DELETED_PROJECT_STATUSES] };
        }

        return ProjectModel.findOne(filter).lean();
    };

    const findProjectByCloudflareProjectName = async ({ projectName, includeDeleted = false }) => {
        if (typeof projectName !== "string" || !projectName.trim()) {
            return null;
        }

        const normalized = projectName.trim().toLowerCase();
        const filter = {
            "providers.cloudflare.projectName": new RegExp(`^${escapeRegexLiteral(normalized)}$`, "i")
        };
        if (!includeDeleted) {
            filter.status = { $in: [...NON_DELETED_PROJECT_STATUSES] };
        }

        return ProjectModel.findOne(filter).lean();
    };

    const listOwnedGitHubRepos = async ({ userId }) => {
        const ownerId = ensureValidAuthUser(userId);
        const docs = await ProjectModel.find(
            {
                userId: toObjectIdIfValid(ownerId),
                status: { $in: [...NON_DELETED_PROJECT_STATUSES] },
                "github.repositoryId": { $type: "number" }
            },
            { github: 1 }
        ).lean();

        const repoIds = new Set();
        const repoNames = new Set();

        for (const doc of docs) {
            if (doc.github && Number.isInteger(doc.github.repositoryId)) {
                repoIds.add(doc.github.repositoryId);
            }
            if (doc.github && typeof doc.github.name === "string" && doc.github.name.trim()) {
                repoNames.add(doc.github.name.trim().toLowerCase());
            }
        }

        return { repoIds, repoNames, count: docs.length };
    };

    const verifyGitHubRepoAccess = async ({ userId, role = "client", repoName }) => {
        const ownerId = ensureValidAuthUser(userId);
        const project = await findProjectByGitHubRepoName({ repoName, includeDeleted: false });

        if (role === "admin") {
            return project ? formatProjectResponse(project) : null;
        }

        if (!project || !isSameUser(project.userId, ownerId)) {
            throw new ValidationError(
                "You do not have permission to access this GitHub repository.",
                403,
                "REPOSITORY_ACCESS_DENIED"
            );
        }

        return formatProjectResponse(project);
    };

    const assertCanUseRepoNameForCreate = async ({ userId, role = "client", repoName }) => {
        const ownerId = ensureValidAuthUser(userId);
        const anyTracked = await findProjectByGitHubRepoName({ repoName, includeDeleted: true });

        if (!anyTracked) {
            return null;
        }

        if (role === "admin") {
            return formatProjectResponse(anyTracked);
        }

        if (!isSameUser(anyTracked.userId, ownerId)) {
            throw new ValidationError(
                `Repository name "${repoName}" is already associated with another user's project.`,
                403,
                "REPOSITORY_OWNERSHIP_CONFLICT"
            );
        }

        if (anyTracked.status === "deleted") {
            throw new ValidationError(
                `Repository "${repoName}" belonged to a deleted project and cannot be automatically reclaimed.`,
                409,
                "REPOSITORY_ALREADY_EXISTS"
            );
        }

        return formatProjectResponse(anyTracked);
    };

    const verifyRenderServiceAccess = async ({ userId, role = "client", serviceId }) => {
        const ownerId = ensureValidAuthUser(userId);
        const project = await findProjectByRenderServiceId({ serviceId, includeDeleted: false });

        if (role === "admin") {
            return project ? formatProjectResponse(project) : null;
        }

        if (!project || !isSameUser(project.userId, ownerId)) {
            throw new ValidationError(
                "You do not have permission to access this Render service.",
                403,
                "PROJECT_ACCESS_DENIED"
            );
        }

        return formatProjectResponse(project);
    };

    const verifyCloudflareProjectAccess = async ({ userId, role = "client", projectName }) => {
        const ownerId = ensureValidAuthUser(userId);
        const project = await findProjectByCloudflareProjectName({ projectName, includeDeleted: false });

        if (role === "admin") {
            return project ? formatProjectResponse(project) : null;
        }

        if (!project || !isSameUser(project.userId, ownerId)) {
            throw new ValidationError(
                "You do not have permission to access this Cloudflare Pages project.",
                403,
                "PROJECT_ACCESS_DENIED"
            );
        }

        return formatProjectResponse(project);
    };

    /**
     * Checks ownership and reserves (or retrieves) a persistent Project record before
     * calling external GitHub / Render / Cloudflare APIs.
     */
    const reserveProjectForUploadOrDeploy = async ({
        userId,
        role = "client",
        projectId = null,
        name,
        visibility = "private",
        description = null,
        retryToken = null,
        allowExistingRepo = false,
        frameworkInfo = null,
        buildConfig = null
    }) => {
        const ownerId = ensureValidAuthUser(userId);
        const slug = normalizeProjectSlug(name);

        if (!slug) {
            throw new ValidationError(
                "Project name cannot be normalized into a valid slug.",
                400,
                "INVALID_PROJECT_SLUG"
            );
        }

        // Cross-user GitHub repo name conflict guard (checks all records, including soft-deleted)
        const repoOwnerProject = await findProjectByGitHubRepoName({
            repoName: name,
            includeDeleted: true
        });
        if (repoOwnerProject && role !== "admin" && !isSameUser(repoOwnerProject.userId, ownerId)) {
            throw new ValidationError(
                `Repository name "${name}" is already associated with another user's project.`,
                403,
                "REPOSITORY_OWNERSHIP_CONFLICT"
            );
        }
        if (
            repoOwnerProject &&
            repoOwnerProject.status === "deleted" &&
            !allowExistingRepo &&
            !retryToken
        ) {
            throw new ValidationError(
                `Repository "${name}" is linked to a previously deleted project and cannot be overwritten.`,
                409,
                "REPOSITORY_ALREADY_EXISTS"
            );
        }

        // 1. Explicit projectId path: verify ownership before touching external APIs
        if (projectId) {
            validateProjectIdOrThrow(projectId);
            const existingById = await ProjectModel.findOne({
                _id: toObjectIdIfValid(projectId),
                status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
            }).lean();

            if (!existingById) {
                throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
            }
            if (role !== "admin" && !isSameUser(existingById.userId, ownerId)) {
                throw new ValidationError(
                    "You do not have permission to modify this project.",
                    403,
                    "PROJECT_ACCESS_DENIED"
                );
            }
            if (
                existingById.github &&
                Number.isInteger(existingById.github.repositoryId) &&
                !retryToken &&
                !allowExistingRepo
            ) {
                throw new ValidationError(
                    `Project "${existingById.name}" already has a linked GitHub repository. Provide a valid retryToken to reuse it.`,
                    409,
                    "REPOSITORY_ALREADY_EXISTS",
                    {
                        existingRepositoryId: existingById.github.repositoryId,
                        existingRepositoryUrl: existingById.github.repositoryUrl
                    }
                );
            }

            return {
                project: formatProjectResponse(existingById),
                created: false
            };
        }

        // 2. Lookup by authenticated owner + normalized slug
        const existingBySlug = await ProjectModel.findOne({
            userId: toObjectIdIfValid(ownerId),
            slug,
            status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
        }).lean();

        if (existingBySlug) {
            if (
                existingBySlug.github &&
                Number.isInteger(existingBySlug.github.repositoryId) &&
                !retryToken &&
                !allowExistingRepo
            ) {
                throw new ValidationError(
                    `Project "${existingBySlug.name}" already exists with a linked GitHub repository. Provide a valid retryToken to reuse it.`,
                    409,
                    "REPOSITORY_ALREADY_EXISTS",
                    {
                        existingRepositoryId: existingBySlug.github.repositoryId,
                        existingRepositoryUrl: existingBySlug.github.repositoryUrl
                    }
                );
            }

            return {
                project: formatProjectResponse(existingBySlug),
                created: false
            };
        }

        // 3. Create new project record
        const initialMetadata = buildMetadataSetFields({ frameworkInfo, buildConfig });
        const buildConfigDoc = {};
        for (const [k, v] of Object.entries(initialMetadata)) {
            if (k.startsWith("buildConfig.")) {
                buildConfigDoc[k.slice("buildConfig.".length)] = v;
            }
        }

        try {
            const created = await ProjectModel.create({
                userId: toObjectIdIfValid(ownerId),
                name: name.trim(),
                slug,
                description: description ? String(description).trim().slice(0, 500) : null,
                visibility: visibility === "public" ? "public" : "private",
                detectedFramework: initialMetadata.detectedFramework || null,
                language: initialMetadata.language || null,
                projectType: initialMetadata.projectType || null,
                buildConfig: buildConfigDoc,
                github: null,
                providers: { render: null, cloudflare: null },
                status: "active",
                deletedAt: null
            });

            return {
                project: formatProjectResponse(created),
                created: true
            };
        } catch (error) {
            if (isDuplicateKeyError(error)) {
                throw buildDuplicateKeyError(error);
            }
            throw error;
        }
    };

    const persistGitHubRepository = async ({
        projectId,
        userId,
        role = "client",
        repoResult,
        status = "repo_created"
    }) => {
        validateProjectIdOrThrow(projectId);
        const ownerId = ensureValidAuthUser(userId);

        const rawRepoId = repoResult ? repoResult.repositoryId : null;
        const numericRepoId = typeof rawRepoId === "number" ? rawRepoId : Number(rawRepoId);
        if (!Number.isInteger(numericRepoId) || numericRepoId <= 0) {
            throw new ValidationError(
                "GitHub repositoryId must be a positive integer.",
                400,
                "INVALID_GITHUB_REPOSITORY_ID"
            );
        }

        const normalizedVisibility =
            typeof repoResult.visibility === "string" && repoResult.visibility.toLowerCase() === "public"
                ? "public"
                : "private";

        const filter = role === "admin"
            ? { _id: toObjectIdIfValid(projectId), status: { $in: [...NON_DELETED_PROJECT_STATUSES] } }
            : {
                _id: toObjectIdIfValid(projectId),
                userId: toObjectIdIfValid(ownerId),
                status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
            };

        let existingDoc = null;
        let setFields = null;

        try {
            existingDoc = await ProjectModel.findOne(filter).lean();

            if (!existingDoc) {
                logPersistenceFailure({
                    fnName: "persistGitHubRepository",
                    operation: "findOne",
                    projectId,
                    repositoryId: numericRepoId,
                    docFound: false,
                    filterKeys: Object.keys(filter)
                });
                throw new ValidationError(
                    "GitHub repository was created or verified, but the project record could not be found.",
                    503,
                    "DATABASE_PERSISTENCE_UNCERTAIN",
                    {
                        reconciliationRequired: true,
                        externalResourceCreated: true,
                        repositoryId: numericRepoId,
                        repositoryName: repoResult.name,
                        repositoryUrl: repoResult.url || repoResult.repositoryUrl || null
                    }
                );
            }

            // CRITICAL: MongoDB throws PathNotViable (code 28) if dot-notation $set writes into
            // a field currently stored as null (e.g., github: null). When github is not yet an
            // object, set the complete subdocument atomically instead.
            if (isPlainObject(existingDoc.github)) {
                setFields = {
                    "github.repositoryId": numericRepoId,
                    "github.owner": repoResult.owner || null,
                    "github.name": repoResult.name || null,
                    "github.repositoryUrl": repoResult.url || repoResult.repositoryUrl || null,
                    "github.defaultBranch": repoResult.defaultBranch || "main",
                    visibility: normalizedVisibility
                };
            } else {
                setFields = {
                    github: {
                        repositoryId: numericRepoId,
                        owner: repoResult.owner || null,
                        name: repoResult.name || null,
                        repositoryUrl: repoResult.url || repoResult.repositoryUrl || null,
                        defaultBranch: repoResult.defaultBranch || "main",
                        lastCommitSha: null
                    },
                    visibility: normalizedVisibility
                };
            }

            if (status) {
                setFields.status = status;
            }

            console.log("[INFO] Saving repository metadata to MongoDB");
            const updated = await ProjectModel.findOneAndUpdate(
                filter,
                { $set: setFields },
                { returnDocument: "after", runValidators: true }
            ).lean();

            if (!updated) {
                logPersistenceFailure({
                    fnName: "persistGitHubRepository",
                    operation: "findOneAndUpdate",
                    projectId,
                    repositoryId: numericRepoId,
                    docFound: false,
                    filterKeys: Object.keys(filter),
                    updatePayload: setFields
                });
                throw new ValidationError(
                    "GitHub repository was created or verified, but the project record could not be updated.",
                    503,
                    "DATABASE_PERSISTENCE_UNCERTAIN",
                    {
                        reconciliationRequired: true,
                        externalResourceCreated: true,
                        repositoryId: numericRepoId,
                        repositoryName: repoResult.name,
                        repositoryUrl: repoResult.url || repoResult.repositoryUrl || null
                    }
                );
            }

            return formatProjectResponse(updated);
        } catch (error) {
            if (error instanceof ValidationError) {
                throw error;
            }
            logPersistenceFailure({
                fnName: "persistGitHubRepository",
                operation: "findOneAndUpdate",
                error,
                projectId,
                repositoryId: numericRepoId,
                docFound: Boolean(existingDoc),
                filterKeys: Object.keys(filter),
                updatePayload: setFields
            });
            if (isDuplicateKeyError(error)) {
                throw buildDuplicateKeyError(error);
            }
            throw new ValidationError(
                "GitHub repository operation succeeded, but saving repository metadata to MongoDB failed. Reconcile before retrying repository creation.",
                503,
                "DATABASE_PERSISTENCE_UNCERTAIN",
                {
                    reconciliationRequired: true,
                    externalResourceCreated: true,
                    repositoryId: numericRepoId,
                    repositoryName: repoResult.name,
                    repositoryUrl: repoResult.url || repoResult.repositoryUrl || null
                }
            );
        }
    };

    const persistGitHubCommit = async ({
        projectId,
        userId,
        role = "client",
        commitSha,
        defaultBranch = null,
        status = "active"
    }) => {
        validateProjectIdOrThrow(projectId);
        const ownerId = ensureValidAuthUser(userId);

        const filter = role === "admin"
            ? { _id: toObjectIdIfValid(projectId), status: { $in: [...NON_DELETED_PROJECT_STATUSES] } }
            : {
                _id: toObjectIdIfValid(projectId),
                userId: toObjectIdIfValid(ownerId),
                status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
            };

        let existingDoc = null;
        let setFields = null;

        try {
            existingDoc = await ProjectModel.findOne(filter).lean();

            if (!existingDoc || !isPlainObject(existingDoc.github)) {
                logPersistenceFailure({
                    fnName: "persistGitHubCommit",
                    operation: "findOne",
                    error: new Error(
                        !existingDoc
                            ? "Project document not found"
                            : "Cannot set github.lastCommitSha when github subdocument is null"
                    ),
                    projectId,
                    docFound: Boolean(existingDoc),
                    filterKeys: Object.keys(filter)
                });
                throw new ValidationError(
                    "Source upload succeeded on GitHub, but updating the project commit SHA failed.",
                    503,
                    "DATABASE_PERSISTENCE_UNCERTAIN",
                    {
                        reconciliationRequired: true,
                        externalResourceCreated: true,
                        commitSha
                    }
                );
            }

            setFields = {
                "github.lastCommitSha": commitSha,
                status
            };
            if (defaultBranch) {
                setFields["github.defaultBranch"] = defaultBranch;
            }

            const updated = await ProjectModel.findOneAndUpdate(
                filter,
                { $set: setFields },
                { returnDocument: "after", runValidators: true }
            ).lean();

            if (!updated) {
                logPersistenceFailure({
                    fnName: "persistGitHubCommit",
                    operation: "findOneAndUpdate",
                    projectId,
                    docFound: false,
                    filterKeys: Object.keys(filter),
                    updatePayload: setFields
                });
                throw new ValidationError(
                    "Source upload succeeded on GitHub, but updating the project commit SHA failed.",
                    503,
                    "DATABASE_PERSISTENCE_UNCERTAIN",
                    {
                        reconciliationRequired: true,
                        externalResourceCreated: true,
                        commitSha
                    }
                );
            }

            return formatProjectResponse(updated);
        } catch (error) {
            if (error instanceof ValidationError) {
                throw error;
            }
            logPersistenceFailure({
                fnName: "persistGitHubCommit",
                operation: "findOneAndUpdate",
                error,
                projectId,
                docFound: Boolean(existingDoc),
                filterKeys: Object.keys(filter),
                updatePayload: setFields
            });
            throw new ValidationError(
                "Source upload succeeded on GitHub, but saving the commit SHA to MongoDB failed.",
                503,
                "DATABASE_PERSISTENCE_UNCERTAIN",
                {
                    reconciliationRequired: true,
                    externalResourceCreated: true,
                    commitSha
                }
            );
        }
    };

    const persistProjectMetadata = async ({
        projectId,
        userId,
        role = "client",
        frameworkInfo = null,
        buildConfig = null
    }) => {
        if (!frameworkInfo && !buildConfig) {
            return null;
        }
        validateProjectIdOrThrow(projectId);
        const ownerId = ensureValidAuthUser(userId);

        const filter = role === "admin"
            ? { _id: toObjectIdIfValid(projectId), status: { $in: [...NON_DELETED_PROJECT_STATUSES] } }
            : {
                _id: toObjectIdIfValid(projectId),
                userId: toObjectIdIfValid(ownerId),
                status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
            };

        const existingDoc = await ProjectModel.findOne(filter).lean();
        if (!existingDoc) {
            return null;
        }

        const setFields = buildSafeMetadataSetFields(
            existingDoc,
            buildMetadataSetFields({ frameworkInfo, buildConfig })
        );
        if (Object.keys(setFields).length === 0) {
            return formatProjectResponse(existingDoc);
        }

        const updated = await ProjectModel.findOneAndUpdate(
            filter,
            { $set: setFields },
            { returnDocument: "after", runValidators: true }
        ).lean();

        return updated ? formatProjectResponse(updated) : null;
    };

    const markProjectUploadFailed = async ({ projectId, userId, role = "client" }) => {
        if (!projectId || !isValidProjectObjectId(String(projectId))) {
            return null;
        }
        const filter = role === "admin"
            ? { _id: toObjectIdIfValid(projectId), status: { $in: [...NON_DELETED_PROJECT_STATUSES] } }
            : {
                _id: toObjectIdIfValid(projectId),
                userId: toObjectIdIfValid(userId),
                status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
            };

        const updated = await ProjectModel.findOneAndUpdate(
            filter,
            { $set: { status: "upload_failed" } },
            { new: true }
        ).lean();

        return updated ? formatProjectResponse(updated) : null;
    };

    const persistRenderProvider = async ({
        projectId,
        userId,
        role = "client",
        serviceId,
        serviceName = null,
        liveUrl = null,
        frameworkInfo = null,
        buildConfig = null
    }) => {
        validateProjectIdOrThrow(projectId);
        const ownerId = ensureValidAuthUser(userId);

        const renderSubdoc = {
            serviceId,
            serviceName: serviceName || null,
            liveUrl: liveUrl || null
        };

        const filter = role === "admin"
            ? { _id: toObjectIdIfValid(projectId), status: { $in: [...NON_DELETED_PROJECT_STATUSES] } }
            : {
                _id: toObjectIdIfValid(projectId),
                userId: toObjectIdIfValid(ownerId),
                status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
            };

        let existingDoc = null;
        let setFields = null;

        try {
            existingDoc = await ProjectModel.findOne(filter).lean();

            if (!existingDoc) {
                logPersistenceFailure({
                    fnName: "persistRenderProvider",
                    operation: "findOne",
                    projectId,
                    serviceId,
                    docFound: false,
                    filterKeys: Object.keys(filter)
                });
                throw new ValidationError(
                    "Render service succeeded, but updating project provider metadata failed.",
                    503,
                    "DATABASE_PERSISTENCE_UNCERTAIN",
                    {
                        reconciliationRequired: true,
                        externalResourceCreated: true,
                        provider: "render",
                        serviceId,
                        serviceName,
                        liveUrl
                    }
                );
            }

            const metadataFields = buildSafeMetadataSetFields(
                existingDoc,
                buildMetadataSetFields({ frameworkInfo, buildConfig })
            );

            // Set complete providers.render subdocument to avoid PathNotViable (code 28) on null
            setFields = isPlainObject(existingDoc.providers)
                ? { "providers.render": renderSubdoc, ...metadataFields }
                : { providers: { render: renderSubdoc, cloudflare: null }, ...metadataFields };

            const updated = await ProjectModel.findOneAndUpdate(
                filter,
                { $set: setFields },
                { returnDocument: "after", runValidators: true }
            ).lean();

            if (!updated) {
                logPersistenceFailure({
                    fnName: "persistRenderProvider",
                    operation: "findOneAndUpdate",
                    projectId,
                    serviceId,
                    docFound: false,
                    filterKeys: Object.keys(filter),
                    updatePayload: setFields
                });
                throw new ValidationError(
                    "Render service succeeded, but updating project provider metadata failed.",
                    503,
                    "DATABASE_PERSISTENCE_UNCERTAIN",
                    {
                        reconciliationRequired: true,
                        externalResourceCreated: true,
                        provider: "render",
                        serviceId,
                        serviceName,
                        liveUrl
                    }
                );
            }

            return formatProjectResponse(updated);
        } catch (error) {
            if (error instanceof ValidationError) {
                throw error;
            }
            logPersistenceFailure({
                fnName: "persistRenderProvider",
                operation: "findOneAndUpdate",
                error,
                projectId,
                serviceId,
                docFound: Boolean(existingDoc),
                filterKeys: Object.keys(filter),
                updatePayload: setFields
            });
            if (isDuplicateKeyError(error)) {
                throw buildDuplicateKeyError(error);
            }
            throw new ValidationError(
                "Render service operation succeeded, but saving provider metadata to MongoDB failed.",
                503,
                "DATABASE_PERSISTENCE_UNCERTAIN",
                {
                    reconciliationRequired: true,
                    externalResourceCreated: true,
                    provider: "render",
                    serviceId,
                    serviceName,
                    liveUrl
                }
            );
        }
    };

    const persistCloudflareProvider = async ({
        projectId,
        userId,
        role = "client",
        cfProjectId = null,
        cfProjectName,
        liveUrl = null,
        frameworkInfo = null,
        buildConfig = null
    }) => {
        validateProjectIdOrThrow(projectId);
        const ownerId = ensureValidAuthUser(userId);

        const cloudflareSubdoc = {
            projectId: cfProjectId || null,
            projectName: cfProjectName,
            liveUrl: liveUrl || null
        };

        const filter = role === "admin"
            ? { _id: toObjectIdIfValid(projectId), status: { $in: [...NON_DELETED_PROJECT_STATUSES] } }
            : {
                _id: toObjectIdIfValid(projectId),
                userId: toObjectIdIfValid(ownerId),
                status: { $in: [...NON_DELETED_PROJECT_STATUSES] }
            };

        let existingDoc = null;
        let setFields = null;

        try {
            existingDoc = await ProjectModel.findOne(filter).lean();

            if (!existingDoc) {
                logPersistenceFailure({
                    fnName: "persistCloudflareProvider",
                    operation: "findOne",
                    projectId,
                    cloudflareProjectName: cfProjectName,
                    docFound: false,
                    filterKeys: Object.keys(filter)
                });
                throw new ValidationError(
                    "Cloudflare Pages project succeeded, but updating project provider metadata failed.",
                    503,
                    "DATABASE_PERSISTENCE_UNCERTAIN",
                    {
                        reconciliationRequired: true,
                        externalResourceCreated: true,
                        provider: "cloudflare",
                        cloudflareProjectId: cfProjectId,
                        cloudflareProjectName: cfProjectName,
                        liveUrl
                    }
                );
            }

            const metadataFields = buildSafeMetadataSetFields(
                existingDoc,
                buildMetadataSetFields({ frameworkInfo, buildConfig })
            );

            // Set complete providers.cloudflare subdocument to avoid PathNotViable (code 28) on null
            setFields = isPlainObject(existingDoc.providers)
                ? { "providers.cloudflare": cloudflareSubdoc, ...metadataFields }
                : { providers: { render: null, cloudflare: cloudflareSubdoc }, ...metadataFields };

            const updated = await ProjectModel.findOneAndUpdate(
                filter,
                { $set: setFields },
                { returnDocument: "after", runValidators: true }
            ).lean();

            if (!updated) {
                logPersistenceFailure({
                    fnName: "persistCloudflareProvider",
                    operation: "findOneAndUpdate",
                    projectId,
                    cloudflareProjectName: cfProjectName,
                    docFound: false,
                    filterKeys: Object.keys(filter),
                    updatePayload: setFields
                });
                throw new ValidationError(
                    "Cloudflare Pages project succeeded, but updating project provider metadata failed.",
                    503,
                    "DATABASE_PERSISTENCE_UNCERTAIN",
                    {
                        reconciliationRequired: true,
                        externalResourceCreated: true,
                        provider: "cloudflare",
                        cloudflareProjectId: cfProjectId,
                        cloudflareProjectName: cfProjectName,
                        liveUrl
                    }
                );
            }

            return formatProjectResponse(updated);
        } catch (error) {
            if (error instanceof ValidationError) {
                throw error;
            }
            logPersistenceFailure({
                fnName: "persistCloudflareProvider",
                operation: "findOneAndUpdate",
                error,
                projectId,
                cloudflareProjectName: cfProjectName,
                docFound: Boolean(existingDoc),
                filterKeys: Object.keys(filter),
                updatePayload: setFields
            });
            if (isDuplicateKeyError(error)) {
                throw buildDuplicateKeyError(error);
            }
            throw new ValidationError(
                "Cloudflare Pages operation succeeded, but saving provider metadata to MongoDB failed.",
                503,
                "DATABASE_PERSISTENCE_UNCERTAIN",
                {
                    reconciliationRequired: true,
                    externalResourceCreated: true,
                    provider: "cloudflare",
                    cloudflareProjectId: cfProjectId,
                    cloudflareProjectName: cfProjectName,
                    liveUrl
                }
            );
        }
    };

    const removeEmptyReservedProject = async ({ projectId, userId }) => {
        if (!projectId || !isValidProjectObjectId(String(projectId))) {
            return;
        }
        await ProjectModel.deleteOne({
            _id: toObjectIdIfValid(projectId),
            userId: toObjectIdIfValid(userId),
            "github.repositoryId": null,
            "providers.render.serviceId": null,
            "providers.cloudflare.projectName": null,
            status: "active"
        });
    };

    return {
        createProjectRecord,
        listUserProjects,
        getProjectByIdForUser,
        updateProjectForUser,
        archiveProjectForUser,
        restoreProjectForUser,
        pinProjectForUser,
        unpinProjectForUser,
        softDeleteProjectForUser,
        deleteProjectWithCleanup,
        findProjectByGitHubRepoName,
        findProjectByGitHubRepoId,
        findProjectByRenderServiceId,
        findProjectByCloudflareProjectName,
        listOwnedGitHubRepos,
        verifyGitHubRepoAccess,
        assertCanUseRepoNameForCreate,
        verifyRenderServiceAccess,
        verifyCloudflareProjectAccess,
        reserveProjectForUploadOrDeploy,
        persistGitHubRepository,
        persistGitHubCommit,
        persistProjectMetadata,
        markProjectUploadFailed,
        persistRenderProvider,
        persistCloudflareProvider,
        removeEmptyReservedProject
    };
};

const defaultProjectService = createProjectService();

export const {
    createProjectRecord,
    listUserProjects,
    getProjectByIdForUser,
    updateProjectForUser,
    archiveProjectForUser,
    restoreProjectForUser,
    pinProjectForUser,
    unpinProjectForUser,
    softDeleteProjectForUser,
    deleteProjectWithCleanup,
    findProjectByGitHubRepoName,
    findProjectByGitHubRepoId,
    findProjectByRenderServiceId,
    findProjectByCloudflareProjectName,
    listOwnedGitHubRepos,
    verifyGitHubRepoAccess,
    assertCanUseRepoNameForCreate,
    verifyRenderServiceAccess,
    verifyCloudflareProjectAccess,
    reserveProjectForUploadOrDeploy,
    persistGitHubRepository,
    persistGitHubCommit,
    persistProjectMetadata,
    markProjectUploadFailed,
    persistRenderProvider,
    persistCloudflareProvider,
    removeEmptyReservedProject
} = defaultProjectService;
