import mongoose from "mongoose";

import {
    PACKAGE_MANAGERS,
    PROJECT_TYPES,
    NON_DELETED_PROJECT_STATUSES,
    normalizeProjectSlug
} from "../models/project.model.js";
import { ValidationError, isValidRepoName, normalizeVisibility } from "./fileValidator.js";
import { isSafeCommandString, sanitizeRelativePath } from "./configValidator.js";
import { evaluateProjectCompatibility } from "../services/rule-based/providerCompatibility.registry.js";

export { normalizeProjectSlug };

export const MAX_PROJECT_PAGE_SIZE = 100;
export const DEFAULT_PROJECT_PAGE_SIZE = 20;

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

const PROTECTED_PROJECT_FIELDS = new Set([
    "_id",
    "id",
    "userId",
    "ownerId",
    "owner",
    "slug",
    "github",
    "repositoryId",
    "repositoryUrl",
    "lastCommitSha",
    "providers",
    "render",
    "cloudflare",
    "serviceId",
    "cloudflareProjectId",
    "cloudflareProjectName",
    "status",
    "archivedAt",
    "archivedBy",
    "isPinned",
    "pinnedAt",
    "sourceUpdate",
    "deploymentSettings",
    "deletion",
    "deletedAt",
    "createdAt",
    "updatedAt",
    "__v",
    "role",
    "isAdmin",
    "latestVersionId",
    "latestVersionNumber",
    "latestAnalysisId",
    "latestDeploymentId"
]);

const ALLOWED_CREATE_FIELDS = [
    "name",
    "description",
    "visibility",
    "detectedFramework",
    "language",
    "projectType",
    "buildConfig"
];

const ALLOWED_UPDATE_FIELDS = [
    "name",
    "description",
    "visibility",
    "detectedFramework",
    "language",
    "projectType",
    "buildConfig"
];

const ALLOWED_BUILD_CONFIG_FIELDS = [
    "buildCommand",
    "installCommand",
    "startCommand",
    "outputDir",
    "rootDirectory",
    "packageManager",
    "runtimeVersion"
];

const ALLOWED_SORT_FIELDS = new Set(["createdAt", "updatedAt", "name"]);

const hasUnsafeMongoKeys = (value) => {
    if (Array.isArray(value)) {
        return value.some((item) => hasUnsafeMongoKeys(item));
    }
    if (value && typeof value === "object") {
        for (const key of Object.keys(value)) {
            if (key.startsWith("$") || key.includes(".")) {
                return true;
            }
            if (hasUnsafeMongoKeys(value[key])) {
                return true;
            }
        }
    }
    return false;
};

export const escapeRegexLiteral = (value) =>
    String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const ensurePlainProjectBody = (body) => {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new ValidationError(
            "Request body must be a valid JSON object.",
            400,
            "INVALID_REQUEST_BODY"
        );
    }

    if (hasUnsafeMongoKeys(body)) {
        throw new ValidationError(
            "Request payload contains prohibited operator or dotted keys.",
            400,
            "UNSAFE_INPUT_KEYS"
        );
    }

    return body;
};

const assertAllowedProjectFields = (body, allowedFields) => {
    const allowedSet = new Set(allowedFields);
    const keys = Object.keys(body);

    const protectedFound = keys.filter((k) => PROTECTED_PROJECT_FIELDS.has(k));
    if (protectedFound.length > 0) {
        throw new ValidationError(
            `Protected field(s) cannot be modified directly: ${protectedFound.join(", ")}.`,
            403,
            "PROTECTED_FIELD_NOT_ALLOWED",
            { protectedFields: protectedFound }
        );
    }

    const unexpectedFound = keys.filter((k) => !allowedSet.has(k));
    if (unexpectedFound.length > 0) {
        throw new ValidationError(
            `Unexpected field(s) in request body: ${unexpectedFound.join(", ")}.`,
            400,
            "UNEXPECTED_FIELDS",
            { unexpectedFields: unexpectedFound }
        );
    }
};

export const isValidProjectObjectId = (id) =>
    typeof id === "string" && OBJECT_ID_HEX_REGEX.test(id) && mongoose.isValidObjectId(id);

export const validateProjectIdOrThrow = (id, fieldName = "project ID") => {
    if (!isValidProjectObjectId(id)) {
        throw new ValidationError(
            `Invalid ${fieldName}.`,
            400,
            "INVALID_PROJECT_ID"
        );
    }
    return id;
};

export const validateProjectNameAndSlug = (rawName, { requireRepoSafe = false } = {}) => {
    if (typeof rawName !== "string") {
        throw new ValidationError(
            "Project name must be a string.",
            400,
            "INVALID_PROJECT_NAME"
        );
    }

    if (/[\0\r\n]/.test(rawName)) {
        throw new ValidationError(
            "Project name contains invalid control characters.",
            400,
            "INVALID_PROJECT_NAME"
        );
    }

    const name = rawName.trim();
    if (name.length < 1 || name.length > 100) {
        throw new ValidationError(
            "Project name must be between 1 and 100 characters.",
            400,
            "INVALID_PROJECT_NAME"
        );
    }

    if (requireRepoSafe && !isValidRepoName(name)) {
        throw new ValidationError(
            "Invalid repository name. Use 1-100 letters, numbers, '.', '_' or '-' (cannot be '.', '..' or end with '.git').",
            400,
            "INVALID_REPOSITORY_NAME"
        );
    }

    if (name === "." || name === ".." || name.toLowerCase().endsWith(".git")) {
        throw new ValidationError(
            "Project name cannot be '.', '..' or end with '.git'.",
            400,
            "INVALID_PROJECT_NAME"
        );
    }

    if (!/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,99}$/.test(name)) {
        throw new ValidationError(
            "Project name must start with a letter or number and contain only letters, numbers, spaces, '.', '_' or '-'.",
            400,
            "INVALID_PROJECT_NAME"
        );
    }

    const slug = normalizeProjectSlug(name);
    if (!slug || !/^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/.test(slug)) {
        throw new ValidationError(
            "Project name cannot be normalized into a valid slug.",
            400,
            "INVALID_PROJECT_SLUG"
        );
    }

    return { name, slug };
};

const validateOptionalTrimmedString = (value, fieldName, maxLength) => {
    if (value === null) {
        return null;
    }
    if (typeof value !== "string") {
        throw new ValidationError(`${fieldName} must be a string or null.`, 400, "INVALID_PROJECT_FIELD");
    }
    if (/[\0]/.test(value)) {
        throw new ValidationError(`${fieldName} contains invalid null characters.`, 400, "INVALID_PROJECT_FIELD");
    }
    const trimmed = value.trim();
    if (!trimmed) {
        return null;
    }
    if (trimmed.length > maxLength) {
        throw new ValidationError(
            `${fieldName} must not exceed ${maxLength} characters.`,
            400,
            "INVALID_PROJECT_FIELD"
        );
    }
    return trimmed;
};

export const validateBuildConfigInput = (rawConfig) => {
    if (rawConfig === null) {
        return null;
    }

    if (!rawConfig || typeof rawConfig !== "object" || Array.isArray(rawConfig)) {
        throw new ValidationError(
            "buildConfig must be a valid JSON object.",
            400,
            "INVALID_BUILD_CONFIGURATION"
        );
    }

    if (hasUnsafeMongoKeys(rawConfig)) {
        throw new ValidationError(
            "buildConfig contains prohibited operator or dotted keys.",
            400,
            "UNSAFE_INPUT_KEYS"
        );
    }

    const allowedSet = new Set(ALLOWED_BUILD_CONFIG_FIELDS);
    const unexpected = Object.keys(rawConfig).filter((k) => !allowedSet.has(k));
    if (unexpected.length > 0) {
        throw new ValidationError(
            `Unexpected field(s) in buildConfig: ${unexpected.join(", ")}.`,
            400,
            "INVALID_BUILD_CONFIGURATION",
            { unexpectedFields: unexpected }
        );
    }

    const cleaned = {};

    for (const cmdField of ["buildCommand", "installCommand", "startCommand"]) {
        if (rawConfig[cmdField] !== undefined) {
            if (rawConfig[cmdField] === null || rawConfig[cmdField] === "") {
                cleaned[cmdField] = null;
            } else if (!isSafeCommandString(rawConfig[cmdField], { allowEmpty: true, allowChainedAnd: true })) {
                throw new ValidationError(
                    `Invalid or unsafe ${cmdField}.`,
                    400,
                    "INVALID_BUILD_CONFIGURATION"
                );
            } else {
                cleaned[cmdField] = rawConfig[cmdField].trim() || null;
            }
        }
    }

    for (const pathField of ["outputDir", "rootDirectory"]) {
        if (rawConfig[pathField] !== undefined) {
            if (rawConfig[pathField] === null || rawConfig[pathField] === "") {
                cleaned[pathField] = null;
            } else {
                const sanitized = sanitizeRelativePath(rawConfig[pathField], {
                    allowDot: true,
                    allowEmpty: true
                });
                if (sanitized === null) {
                    throw new ValidationError(
                        `Invalid or unsafe ${pathField}.`,
                        400,
                        "INVALID_BUILD_CONFIGURATION"
                    );
                }
                cleaned[pathField] = sanitized;
            }
        }
    }

    if (rawConfig.packageManager !== undefined) {
        if (rawConfig.packageManager === null || rawConfig.packageManager === "") {
            cleaned.packageManager = null;
        } else if (typeof rawConfig.packageManager !== "string") {
            throw new ValidationError(
                "packageManager must be a string or null.",
                400,
                "INVALID_BUILD_CONFIGURATION"
            );
        } else {
            const pm = rawConfig.packageManager.trim().toLowerCase();
            if (!PACKAGE_MANAGERS.includes(pm)) {
                throw new ValidationError(
                    `packageManager must be one of: ${PACKAGE_MANAGERS.join(", ")}.`,
                    400,
                    "INVALID_BUILD_CONFIGURATION"
                );
            }
            cleaned.packageManager = pm;
        }
    }

    if (rawConfig.runtimeVersion !== undefined) {
        cleaned.runtimeVersion = validateOptionalTrimmedString(
            rawConfig.runtimeVersion,
            "buildConfig.runtimeVersion",
            64
        );
    }

    return cleaned;
};

const validateProjectFields = (body) => {
    const cleaned = {};

    if (body.name !== undefined) {
        const { name, slug } = validateProjectNameAndSlug(body.name);
        cleaned.name = name;
        cleaned.slug = slug;
    }

    if (body.description !== undefined) {
        cleaned.description = validateOptionalTrimmedString(body.description, "description", 500);
    }

    if (body.visibility !== undefined) {
        cleaned.visibility = normalizeVisibility(body.visibility);
    }

    if (body.detectedFramework !== undefined) {
        cleaned.detectedFramework = validateOptionalTrimmedString(
            body.detectedFramework,
            "detectedFramework",
            100
        );
    }

    if (body.language !== undefined) {
        cleaned.language = validateOptionalTrimmedString(body.language, "language", 60);
    }

    if (body.projectType !== undefined) {
        if (body.projectType === null || body.projectType === "") {
            cleaned.projectType = null;
        } else if (typeof body.projectType !== "string") {
            throw new ValidationError(
                "projectType must be a string or null.",
                400,
                "INVALID_PROJECT_TYPE"
            );
        } else {
            const pt = body.projectType.trim().toLowerCase();
            if (!PROJECT_TYPES.includes(pt)) {
                throw new ValidationError(
                    `projectType must be one of: ${PROJECT_TYPES.join(", ")}.`,
                    400,
                    "INVALID_PROJECT_TYPE"
                );
            }
            cleaned.projectType = pt;
        }
    }

    if (body.buildConfig !== undefined) {
        const config = validateBuildConfigInput(body.buildConfig);
        cleaned.buildConfig = config;
    }

    return cleaned;
};

export const validateCreateProjectInput = (rawBody) => {
    const body = ensurePlainProjectBody(rawBody);
    assertAllowedProjectFields(body, ALLOWED_CREATE_FIELDS);

    if (body.name === undefined) {
        throw new ValidationError(
            "Project name is required.",
            400,
            "MISSING_PROJECT_NAME"
        );
    }

    const cleaned = validateProjectFields(body);
    if (cleaned.visibility === undefined) {
        cleaned.visibility = "private";
    }
    return cleaned;
};

export const validateUpdateProjectInput = (rawBody) => {
    const body = ensurePlainProjectBody(rawBody);
    assertAllowedProjectFields(body, ALLOWED_UPDATE_FIELDS);

    if (Object.keys(body).length === 0) {
        throw new ValidationError(
            "Provide at least one updatable project field.",
            400,
            "EMPTY_UPDATE_PAYLOAD"
        );
    }

    return validateProjectFields(body);
};

export const validateListProjectsQuery = (rawQuery = {}) => {
    const query = rawQuery && typeof rawQuery === "object" ? rawQuery : {};

    const rawPage = query.page !== undefined ? Number(String(query.page).trim()) : 1;
    const rawLimit = query.limit !== undefined
        ? Number(String(query.limit).trim())
        : DEFAULT_PROJECT_PAGE_SIZE;

    const page = Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 10000 ? rawPage : 1;
    const limit = Number.isInteger(rawLimit) && rawLimit >= 1
        ? Math.min(rawLimit, MAX_PROJECT_PAGE_SIZE)
        : DEFAULT_PROJECT_PAGE_SIZE;

    const search = typeof query.search === "string" && query.search.trim()
        ? query.search.trim().slice(0, 100)
        : null;

    const framework = typeof query.framework === "string" && query.framework.trim()
        ? query.framework.trim().slice(0, 100)
        : null;

    let status = null;
    if (typeof query.status === "string" && query.status.trim()) {
        const candidate = query.status.trim().toLowerCase();
        if (!NON_DELETED_PROJECT_STATUSES.includes(candidate)) {
            throw new ValidationError(
                `Invalid status filter. Allowed values: ${NON_DELETED_PROJECT_STATUSES.join(", ")}.`,
                400,
                "INVALID_STATUS_FILTER"
            );
        }
        status = candidate;
    }

    let archived = null;
    if (query.archived !== undefined && String(query.archived).trim() !== "") {
        const rawArchived = String(query.archived).trim().toLowerCase();
        if (rawArchived === "true") {
            archived = true;
        } else if (rawArchived === "false") {
            archived = false;
        } else {
            throw new ValidationError(
                "Invalid archived filter. Allowed values: true, false.",
                400,
                "INVALID_ARCHIVED_FILTER"
            );
        }
    }

    let pinFirst = true;
    if (query.pinFirst !== undefined && String(query.pinFirst).trim() !== "") {
        const rawPinFirst = String(query.pinFirst).trim().toLowerCase();
        if (rawPinFirst === "false") {
            pinFirst = false;
        } else if (rawPinFirst === "true") {
            pinFirst = true;
        } else {
            throw new ValidationError(
                "Invalid pinFirst filter. Allowed values: true, false.",
                400,
                "INVALID_PIN_FILTER"
            );
        }
    }

    let sortBy = "createdAt";
    if (typeof query.sortBy === "string" && query.sortBy.trim()) {
        const candidate = query.sortBy.trim();
        if (!ALLOWED_SORT_FIELDS.has(candidate)) {
            throw new ValidationError(
                "Invalid sortBy parameter. Allowed values: createdAt, updatedAt, name.",
                400,
                "INVALID_SORT_PARAMETER"
            );
        }
        sortBy = candidate;
    }

    let sortOrder = "desc";
    if (typeof query.sortOrder === "string" && query.sortOrder.trim()) {
        const candidate = query.sortOrder.trim().toLowerCase();
        if (candidate !== "asc" && candidate !== "desc") {
            throw new ValidationError(
                "Invalid sortOrder parameter. Allowed values: asc, desc.",
                400,
                "INVALID_SORT_PARAMETER"
            );
        }
        sortOrder = candidate;
    }

    return { page, limit, search, framework, status, archived, pinFirst, sortBy, sortOrder };
};

const ALLOWED_DELETE_FIELDS = new Set([
    "deleteRender",
    "deleteCloudflare",
    "deleteGithub",
    "abandonCleanup",
    "confirmationName"
]);

export const validateDeleteProjectInput = (rawBody) => {
    // Preserve backward compatibility for empty workspace-only DELETE /api/projects/:id requests
    if (rawBody === undefined || rawBody === null || rawBody === "") {
        return {
            deleteRender: false,
            deleteCloudflare: false,
            deleteGithub: false,
            abandonCleanup: false,
            confirmationName: null
        };
    }

    const body = ensurePlainProjectBody(rawBody);
    const keys = Object.keys(body);

    const unexpected = keys.filter((k) => !ALLOWED_DELETE_FIELDS.has(k));
    if (unexpected.length > 0) {
        throw new ValidationError(
            `Unexpected field(s) in delete request body: ${unexpected.join(", ")}.`,
            400,
            "UNEXPECTED_FIELDS",
            { unexpectedFields: unexpected }
        );
    }

    const parseStrictBoolean = (fieldName) => {
        if (body[fieldName] === undefined) {
            return false;
        }
        if (typeof body[fieldName] !== "boolean") {
            throw new ValidationError(
                `${fieldName} must be a boolean.`,
                400,
                "INVALID_DELETE_OPTION"
            );
        }
        return body[fieldName];
    };

    const deleteRender = parseStrictBoolean("deleteRender");
    const deleteCloudflare = parseStrictBoolean("deleteCloudflare");
    const deleteGithub = parseStrictBoolean("deleteGithub");
    const abandonCleanup = parseStrictBoolean("abandonCleanup");

    let confirmationName = null;
    if (body.confirmationName !== undefined && body.confirmationName !== null) {
        if (typeof body.confirmationName !== "string") {
            throw new ValidationError(
                "confirmationName must be a string.",
                400,
                "INVALID_CONFIRMATION_NAME"
            );
        }
        if (/[\0\r\n]/.test(body.confirmationName) || body.confirmationName.length > 100) {
            throw new ValidationError(
                "confirmationName is invalid.",
                400,
                "INVALID_CONFIRMATION_NAME"
            );
        }
        confirmationName = body.confirmationName.trim() || null;
    }

    return {
        deleteRender,
        deleteCloudflare,
        deleteGithub,
        abandonCleanup,
        confirmationName
    };
};

export const summarizeSourceUpdate = (sourceUpdate, now = new Date()) => {
    const raw = sourceUpdate && typeof sourceUpdate === "object" ? sourceUpdate : {};
    const status = typeof raw.status === "string" ? raw.status : "idle";
    const hasPendingCommit = typeof raw.pendingCommitSha === "string" && raw.pendingCommitSha.trim().length > 0;
    const lockExpiresAt = raw.lockExpiresAt ? new Date(raw.lockExpiresAt) : null;
    const lockActive = Boolean(
        status === "processing" &&
        lockExpiresAt instanceof Date &&
        !Number.isNaN(lockExpiresAt.getTime()) &&
        lockExpiresAt.getTime() > now.getTime()
    );
    const lockExpired = Boolean(status === "processing" && !lockActive);

    if (status === "db_pending" && hasPendingCommit) {
        return {
            status: "db_pending",
            isBusy: false,
            requiresRecovery: true,
            canReconcile: true,
            isUncertain: false
        };
    }

    if (lockActive) {
        return {
            status: "processing",
            isBusy: true,
            requiresRecovery: false,
            canReconcile: false,
            isUncertain: false
        };
    }

    if (lockExpired && hasPendingCommit) {
        return {
            status: "db_pending",
            isBusy: false,
            requiresRecovery: true,
            canReconcile: true,
            isUncertain: true
        };
    }

    if (lockExpired && !hasPendingCommit) {
        return {
            status: "uncertain",
            isBusy: false,
            requiresRecovery: true,
            canReconcile: false,
            isUncertain: true
        };
    }

    if (status === "failed") {
        return {
            status: hasPendingCommit ? "db_pending" : "failed",
            isBusy: false,
            requiresRecovery: hasPendingCommit,
            canReconcile: hasPendingCommit,
            isUncertain: false
        };
    }

    return {
        status: "idle",
        isBusy: false,
        requiresRecovery: false,
        canReconcile: false,
        isUncertain: false
    };
};

export const formatProjectResponse = (project) => {
    if (!project) {
        return null;
    }

    const src = typeof project.toObject === "function" ? project.toObject() : project;

    return {
        id: String(src._id || src.id),
        userId: String(src.userId),
        name: src.name,
        slug: src.slug,
        description: src.description ?? null,
        visibility: src.visibility || "private",
        detectedFramework: src.detectedFramework ?? null,
        language: src.language ?? null,
        projectType: src.projectType ?? null,
        buildConfig: src.buildConfig
            ? {
                buildCommand: src.buildConfig.buildCommand ?? null,
                installCommand: src.buildConfig.installCommand ?? null,
                startCommand: src.buildConfig.startCommand ?? null,
                outputDir: src.buildConfig.outputDir ?? null,
                rootDirectory: src.buildConfig.rootDirectory ?? null,
                packageManager: src.buildConfig.packageManager ?? null,
                runtimeVersion: src.buildConfig.runtimeVersion ?? null
            }
            : {},
        github: src.github && (src.github.repositoryId !== null || src.github.name)
            ? {
                repositoryId: src.github.repositoryId ?? null,
                owner: src.github.owner ?? null,
                name: src.github.name ?? null,
                repositoryUrl: src.github.repositoryUrl ?? null,
                defaultBranch: src.github.defaultBranch || "main",
                lastCommitSha: src.github.lastCommitSha ?? null
            }
            : null,
        providers: {
            render: src.providers && src.providers.render && src.providers.render.serviceId
                ? {
                    serviceId: src.providers.render.serviceId,
                    serviceName: src.providers.render.serviceName ?? null,
                    liveUrl: src.providers.render.liveUrl ?? null
                }
                : null,
            cloudflare: src.providers && src.providers.cloudflare && (src.providers.cloudflare.projectId || src.providers.cloudflare.projectName)
                ? {
                    projectId: src.providers.cloudflare.projectId ?? null,
                    projectName: src.providers.cloudflare.projectName ?? null,
                    liveUrl: src.providers.cloudflare.liveUrl ?? null
                }
                : null
        },
        status: src.status || "active",
        archivedAt: src.archivedAt ?? null,
        archivedBy: src.archivedBy ? String(src.archivedBy) : null,
        isPinned: Boolean(src.isPinned),
        pinnedAt: src.pinnedAt ?? null,
        latestVersionId: src.latestVersionId ? String(src.latestVersionId) : null,
        latestVersionNumber: Number.isInteger(src.latestVersionNumber) ? src.latestVersionNumber : 0,
        sourceUpdate: summarizeSourceUpdate(src.sourceUpdate),
        deploymentSettings: {
            autoDeploy: {
                enabled: Boolean(src.deploymentSettings?.autoDeploy?.enabled),
                providers: Array.isArray(src.deploymentSettings?.autoDeploy?.providers)
                    ? src.deploymentSettings.autoDeploy.providers.filter(
                        (p) => p === "render" || p === "cloudflare"
                    )
                    : [],
                updatedAt: src.deploymentSettings?.autoDeploy?.updatedAt ?? null
            }
        },
        deletion: src.deletion && src.deletion.cleanupStatus && src.deletion.cleanupStatus !== "idle"
            ? {
                cleanupStatus: src.deletion.cleanupStatus,
                renderCleanupStatus: src.deletion.renderCleanupStatus || "not_requested",
                cloudflareCleanupStatus: src.deletion.cloudflareCleanupStatus || "not_requested",
                githubCleanupStatus: src.deletion.githubCleanupStatus || "not_requested",
                deletionRequestedAt: src.deletion.deletionRequestedAt ?? null,
                cleanupCompletedAt: src.deletion.cleanupCompletedAt ?? null,
                lastCleanupError: src.deletion.lastCleanupError ?? null
            }
            : null,
        deletedAt: src.deletedAt ?? null,
        compatibility: evaluateProjectCompatibility({
            framework: src.detectedFramework ?? null,
            projectType: src.projectType ?? null
        }),
        createdAt: src.createdAt ?? null,
        updatedAt: src.updatedAt ?? null
    };
};
