import crypto from "node:crypto";
import { Project } from "../models/project.model.js";
import { StagedUpload } from "../models/stagedUpload.model.js";
import {
    ValidationError,
    isValidRepoName,
    normalizeVisibility
} from "../utils/fileValidator.js";
import { cleanupPaths } from "../utils/cleanup.js";
import { extractAndValidateZip } from "../services/zip.service.js";
import {
    createRetryToken,
    verifyRetryToken,
    prepareRepositoryForUpload,
    uploadFilesToRepository,
    replaceRepositorySnapshot,
    restoreRepositorySnapshot,
    deleteRepository as deleteGitHubRepository
} from "../services/github.service.js";
import {
    assertVersionSchemaCompatible,
    createProjectVersion,
    getProjectVersions,
    getProjectVersionByNumber,
    reconcileVersionPersistence
} from "../services/projectVersion.service.js";
import { getRepository, getBranchHeadSha } from "../services/github.service.js";
import {
    deleteRenderService,
    getServiceDetails,
    triggerDeploy,
    startDeploymentMonitor
} from "../services/render.service.js";
import {
    createOrUpdateRenderRecord,
    hasActiveRenderDeploymentForTarget
} from "../services/renderDeploymentLog.service.js";
import {
    deleteCloudflareProject,
    getPagesProject,
    triggerPagesDeployment,
    createOrUpdateCloudflareRecord,
    hasActiveCloudflareDeploymentForTarget,
    startCloudflareDeploymentMonitor
} from "../services/cloudflare.service.js";
import { evaluateProjectCompatibility } from "../services/rule-based/providerCompatibility.registry.js";
import { validateDeleteProjectInput } from "../utils/projectValidation.utils.js";
import { getPublicUploadLimits } from "../utils/uploadConfig.js";
import { analyzeProjectRuleFirst } from "../services/ruleBasedAnalysis.service.js";
import { createProjectAnalyzeHandler } from "../utils/analysisController.utils.js";
import { scanProjectFiles } from "../services/rule-based/projectScanner.service.js";
import { detectPackageManager } from "../services/rule-based/packageManagerDetector.service.js";
import { evaluateFrameworkRules } from "../services/rule-based/frameworkRules.registry.js";
import { generateDeploymentConfig } from "../services/rule-based/configGenerator.service.js";
import { createProjectFromStagedUpload } from "../services/projectCreation.service.js";
import { validateBuildConfigInput } from "../utils/projectValidation.utils.js";
import {
    claimStagedUpload,
    loadStagedUploadFiles,
    markStagedUploadCommitPrepared,
    markStagedUploadConsumed,
    markStagedUploadFailed,
    renewStagedUploadLease,
    getStagedUploadStatus,
    cancelStagedUpload
} from "../services/stagedUpload.service.js";
import * as defaultProjectService from "../services/project.service.js";

/**
 * Pure, deterministic, zero-AI metadata extraction executed during ZIP upload so
 * subsequent Project ID-based Render/Cloudflare deployments can read stored buildConfig.
 * Never triggers AI and never blocks upload if a project uses an unrecognized stack.
 */
const extractDeterministicProjectMetadata = (files) => {
    try {
        if (!Array.isArray(files) || files.length === 0) {
            return null;
        }
        const scanResult = scanProjectFiles(files);
        const pmResult = detectPackageManager(scanResult);
        if (pmResult.conflict) {
            return null;
        }
        const matches = evaluateFrameworkRules(scanResult);
        const topMatch = matches[0] || null;
        if (!topMatch) {
            return null;
        }
        const configResult = generateDeploymentConfig({
            scanResult,
            frameworkMatch: topMatch,
            packageManagerResult: pmResult
        });
        return {
            framework: configResult.framework,
            programmingLanguage: configResult.programmingLanguage || null,
            projectType: configResult.projectType || null,
            packageManager: configResult.packageManager || null,
            installCommand: configResult.configuration?.installCommand ?? null,
            buildCommand: configResult.configuration?.buildCommand ?? null,
            startCommand: configResult.configuration?.startCommand ?? null,
            outputDir: configResult.configuration?.outputDir ?? null,
            rootDirectory: configResult.rootDirectory === "." ? "" : (configResult.rootDirectory || "")
        };
    } catch (error) {
        console.warn(
            "[Upload] Deterministic framework metadata extraction skipped:",
            error?.code || error?.name || "ExtractionError"
        );
        return null;
    }
};

const handleProjectError = (res, error, fallbackCode = "PROJECT_ERROR", fallbackMessage = "Project request failed.") => {
    if (error instanceof ValidationError || (error && typeof error.status === "number" && error.code)) {
        const payload = {
            success: false,
            code: error.code || fallbackCode,
            message: error.message || fallbackMessage
        };
        if (error.details !== undefined) {
            payload.details = error.details;
        }
        return res.status(error.status || 400).json(payload);
    }

    if (error && error.name === "ValidationError" && error.errors) {
        const messages = Object.values(error.errors)
            .map((e) => e && e.message)
            .filter(Boolean);
        return res.status(400).json({
            success: false,
            code: "VALIDATION_ERROR",
            message: messages[0] || "Invalid project data."
        });
    }

    if (error && error.name === "CastError") {
        return res.status(400).json({
            success: false,
            code: "INVALID_PROJECT_ID",
            message: "Invalid project ID."
        });
    }

    if (error && error.code === 11000) {
        return res.status(409).json({
            success: false,
            code: "DUPLICATE_PROJECT_RESOURCE",
            message: "A project with conflicting unique identifiers already exists."
        });
    }

    return res.status(500).json({
        success: false,
        code: fallbackCode,
        message: fallbackMessage
    });
};

export const analyzeUploadedProject = createProjectAnalyzeHandler({
    analyzeFiles: analyzeProjectRuleFirst,
    defaultErrorCode: "PROJECT_ANALYSIS_FAILED",
    defaultErrorMessage: "Failed to analyze uploaded project.",
    includeProviderMetadata: true,
    ruleBasedMode: true,
    stageUploads: true
});

export const createProjectController = (projectService = defaultProjectService) => {
    const createProject = async (req, res) => {
        try {
            const project = await projectService.createProjectRecord({
                userId: req.user.id,
                input: req.body
            });

            return res.status(201).json({
                success: true,
                message: "Project created successfully",
                project
            });
        } catch (error) {
            return handleProjectError(res, error, "PROJECT_CREATE_FAILED", "Failed to create project.");
        }
    };

    const listProjects = async (req, res) => {
        try {
            const result = await projectService.listUserProjects({
                userId: req.user.id,
                query: req.query
            });

            return res.status(200).json({
                success: true,
                projects: result.projects,
                pagination: result.pagination,
                counts: result.counts
            });
        } catch (error) {
            return handleProjectError(res, error, "PROJECT_LIST_FAILED", "Failed to list projects.");
        }
    };

    const getProjectById = async (req, res) => {
        try {
            const project = req.project || await projectService.getProjectByIdForUser({
                projectId: req.params.id,
                userId: req.user.id,
                role: req.user.role
            });

            return res.status(200).json({
                success: true,
                project
            });
        } catch (error) {
            return handleProjectError(res, error, "PROJECT_FETCH_FAILED", "Failed to retrieve project.");
        }
    };

    const updateProject = async (req, res) => {
        try {
            const project = await projectService.updateProjectForUser({
                projectId: req.params.id,
                userId: req.user.id,
                role: req.user.role,
                updates: req.body
            });

            return res.status(200).json({
                success: true,
                message: "Project updated successfully",
                project
            });
        } catch (error) {
            return handleProjectError(res, error, "PROJECT_UPDATE_FAILED", "Failed to update project.");
        }
    };

    const deleteProject = async (req, res) => {
        try {
            const options = validateDeleteProjectInput(req.body);
            const result = await projectService.deleteProjectWithCleanup({
                projectId: req.params.id,
                userId: req.user.id,
                role: req.user.role,
                options,
                providerAdapters: {
                    deleteRenderService,
                    deleteCloudflareProject,
                    deleteGitHubRepository
                }
            });

            const statusCode = result.projectDeleted
                ? 200
                : result.partialFailure
                    ? 207
                    : 502;

            return res.status(statusCode).json({
                ...result,
                archived: Boolean(result.archived),
                project: result.projectDeleted
                    ? { id: result.projectId, status: "deleted", archived: Boolean(result.archived) }
                    : undefined
            });
        } catch (error) {
            return handleProjectError(res, error, "PROJECT_DELETE_FAILED", "Failed to delete project.");
        }
    };

    const archiveProject = async (req, res) => {
        try {
            const project = await projectService.archiveProjectForUser({
                projectId: req.params.id,
                userId: req.user.id,
                role: req.user.role
            });

            return res.status(200).json({
                success: true,
                message: "Project archived successfully",
                project
            });
        } catch (error) {
            return handleProjectError(res, error, "PROJECT_ARCHIVE_FAILED", "Failed to archive project.");
        }
    };

    const restoreProject = async (req, res) => {
        try {
            const project = await projectService.restoreProjectForUser({
                projectId: req.params.id,
                userId: req.user.id,
                role: req.user.role
            });

            return res.status(200).json({
                success: true,
                message: "Project restored successfully",
                project
            });
        } catch (error) {
            return handleProjectError(res, error, "PROJECT_RESTORE_FAILED", "Failed to restore project.");
        }
    };

    const pinProject = async (req, res) => {
        try {
            const project = await projectService.pinProjectForUser({
                projectId: req.params.id,
                userId: req.user.id,
                role: req.user.role
            });

            return res.status(200).json({
                success: true,
                message: "Project pinned",
                project
            });
        } catch (error) {
            return handleProjectError(res, error, "PROJECT_PIN_FAILED", "Failed to pin project.");
        }
    };

    const unpinProject = async (req, res) => {
        try {
            const project = await projectService.unpinProjectForUser({
                projectId: req.params.id,
                userId: req.user.id,
                role: req.user.role
            });

            return res.status(200).json({
                success: true,
                message: "Project unpinned",
                project
            });
        } catch (error) {
            return handleProjectError(res, error, "PROJECT_UNPIN_FAILED", "Failed to unpin project.");
        }
    };

    return {
        createProject,
        listProjects,
        getProjectById,
        updateProject,
        archiveProject,
        restoreProject,
        pinProject,
        unpinProject,
        deleteProject
    };
};

const defaultProjectController = createProjectController();

export const {
    createProject,
    listProjects,
    getProjectById,
    updateProject,
    archiveProject,
    restoreProject,
    pinProject,
    unpinProject,
    deleteProject
} = defaultProjectController;

export const uploadProject = async (req, res) => {
    const startTime = Date.now();
    const correlationId =
        req.body?.operationId ||
        (typeof req.get === "function" ? req.get("x-operation-id") : null) ||
        crypto.randomUUID();
    const uploadDir = req.uploadContext ? req.uploadContext.uploadDir : null;
    const extractDir = req.uploadContext ? req.uploadContext.extractDir : null;

    let extractionCompleted = false;
    let stagedUploadId =
        req.body && typeof req.body.uploadId === "string"
            ? req.body.uploadId.trim()
            : null;
    let stagedClaim = null;
    let stagedOperationId = null;
    let effectiveUploadDir = uploadDir;
    let effectiveExtractDir = extractDir;
    let stagedConsumed = false;
    let retryToken = null;
    let projectRecord = null;
    let reservedProjectCreated = false;
    let repoResult = null;
    let repoPersisted = false;
    let commitShaResult = null;
    let responseStatus = 500;
    let responseBody = null;

    try {
        if (!req.user || !req.user.id) {
            throw new ValidationError(
                "Authentication required. Provide a valid Bearer access token.",
                401,
                "AUTHENTICATION_REQUIRED"
            );
        }
        console.log("[ProjectCreation]", JSON.stringify({
            operationId: correlationId,
            stage: "START",
            elapsedMs: Date.now() - startTime
        }));

        if (
            stagedUploadId &&
            req.file
        ) {
            throw new ValidationError(
                "Ambiguous upload: send either uploadId or a multipart ZIP, not both.",
                400,
                "AMBIGUOUS_UPLOAD_REQUEST"
            );
        }

        if (!stagedUploadId && !req.file) {
            return res.status(400).json({
                success: false,
                code: "MISSING_ZIP_FILE",
                message: "Missing ZIP file. Upload a .zip archive under form field 'file'.",
                uploadedZipFilename: null,
                extractionStatus: "failed",
                repositoryCreationStatus: "not_created",
                uploadStatus: "failed",
                durationMs: Date.now() - startTime
            });
        }

        const rawName = req.body && typeof req.body.name === "string"
            ? req.body.name.trim()
            : "";

        if (!isValidRepoName(rawName)) {
            return res.status(400).json({
                success: false,
                code: "INVALID_REPOSITORY_NAME",
                message: "Invalid repository name. Use 1-100 letters, numbers, '.', '_' or '-' (cannot be '.', '..' or end with '.git').",
                uploadedZipFilename,
                extractionStatus: "not_attempted",
                repositoryCreationStatus: "not_created",
                uploadStatus: "failed",
                durationMs: Date.now() - startTime
            });
        }

        const visibility = normalizeVisibility(req.body ? req.body.visibility : undefined);
        const description = req.body && typeof req.body.description === "string"
            ? req.body.description.trim()
            : null;
        const requestedProjectId = req.body && typeof req.body.projectId === "string" && req.body.projectId.trim()
            ? req.body.projectId.trim()
            : null;
        retryToken = (req.body && typeof req.body.retryToken === "string" && req.body.retryToken.trim())
            || req.get("x-retry-token")
            || null;

        const submittedBuildConfig =
            req.body && req.body.buildConfig !== undefined
                ? validateBuildConfigInput(req.body.buildConfig)
                : null;

        let extraction = null;
        let uploadedZipFilename = req.file ? req.file.originalname : null;

        // 1. Staged upload: integrity-check and reuse already extracted validated files.
        // Multipart requests retain the backward-compatible one-off extraction path.
        if (stagedUploadId) {
            console.log("[ProjectCreation]", JSON.stringify({
                operationId: correlationId,
                stage: "STAGING_CLAIM_ATTEMPT",
                uploadId: stagedUploadId,
                elapsedMs: Date.now() - startTime
            }));
            stagedClaim = await claimStagedUpload({
                uploadId: stagedUploadId,
                userId: req.user.id
            });

            if (stagedClaim.alreadyConsumed) {
                if (stagedClaim.snapshot) {
                    return res.status(200).json(stagedClaim.snapshot);
                }
                throw new ValidationError(
                    "This staged upload was already consumed.",
                    409,
                    "STAGED_UPLOAD_ALREADY_CONSUMED"
                );
            }

            stagedOperationId = stagedClaim.operationId;
            const loaded = await loadStagedUploadFiles(stagedClaim.staged);
            extraction = loaded;
            effectiveUploadDir = loaded.uploadDir;
            effectiveExtractDir = loaded.extractDir;
            uploadedZipFilename = stagedClaim.staged.originalFilename;
            extractionCompleted = true;
            console.log("[ProjectCreation]", JSON.stringify({
                operationId: correlationId,
                stage: "INTEGRITY_VERIFIED",
                fileCount: loaded.files.length,
                elapsedMs: Date.now() - startTime
            }));
        } else {
            // 1. Validate & extract ZIP before creating a project record or GitHub repository
            extraction = await extractAndValidateZip(req.file.path, extractDir);
            extractionCompleted = true;
        }

        // 1b. Extract deterministic, zero-AI project metadata for future manual deployments
        const detectedMetadata = extractDeterministicProjectMetadata(extraction.files);

        // 2. Check existing project ownership and create or reserve the project record
        const reserved = await defaultProjectService.reserveProjectForUploadOrDeploy({
            userId: req.user.id,
            role: req.user.role,
            projectId: requestedProjectId,
            name: rawName,
            visibility,
            description,
            retryToken,
            frameworkInfo: detectedMetadata,
            buildConfig: submittedBuildConfig
        });
        projectRecord = reserved.project;
        reservedProjectCreated = reserved.created;
        console.log("[ProjectCreation]", JSON.stringify({
            operationId: correlationId,
            stage: "PROJECT_RESERVED",
            projectId: projectRecord.id,
            elapsedMs: Date.now() - startTime
        }));

        // 2b. Verify retryToken ownership binding before touching GitHub API
        if (retryToken) {
            const retryPayload = verifyRetryToken(retryToken, rawName);
            if (
                retryPayload.userId &&
                req.user.role !== "admin" &&
                String(retryPayload.userId) !== String(req.user.id)
            ) {
                throw new ValidationError(
                    "Retry token does not belong to the authenticated user.",
                    403,
                    "RETRY_OWNERSHIP_MISMATCH"
                );
            }
            if (
                retryPayload.projectId &&
                String(retryPayload.projectId) !== String(projectRecord.id)
            ) {
                throw new ValidationError(
                    "Retry token does not match the specified project.",
                    403,
                    "RETRY_OWNERSHIP_MISMATCH"
                );
            }
        }

        // 3. Create a new repository or verify & reuse on controlled retry
        // Allow reuse when the authenticated user owns this incomplete project record with a stored repositoryId
        const ownedRetryRepoId =
            !retryToken &&
            projectRecord &&
            (projectRecord.status === "repo_created" || projectRecord.status === "upload_failed") &&
            projectRecord.github?.repositoryId
                ? projectRecord.github.repositoryId
                : null;
        repoResult = await prepareRepositoryForUpload(
            rawName,
            visibility,
            retryToken,
            { expectedRepositoryId: ownedRetryRepoId }
        );
        console.log(
            repoResult.created
                ? "[INFO] GitHub repository created successfully"
                : "[INFO] GitHub repository reused successfully"
        );

        // 4. Persist GitHub repository metadata immediately after creation/reuse
        projectRecord = await defaultProjectService.persistGitHubRepository({
            projectId: projectRecord.id,
            userId: req.user.id,
            role: req.user.role,
            repoResult,
            status: "repo_created"
        });
        repoPersisted = true;
        console.log("[ProjectCreation]", JSON.stringify({
            operationId: correlationId,
            stage: "REPOSITORY_CREATED",
            projectId: projectRecord.id,
            repositoryId: repoResult.repositoryId,
            elapsedMs: Date.now() - startTime
        }));

        // 5. Upload extracted files in a single commit
        let uploadResult = null;
        if (
            stagedClaim &&
            stagedClaim.staged.commitSha &&
            stagedClaim.staged.projectId &&
            String(stagedClaim.staged.projectId) === String(projectRecord.id)
        ) {
            uploadResult = {
                commitSha: stagedClaim.staged.commitSha,
                treeSha: stagedClaim.staged.treeSha || null,
                branch: repoResult.defaultBranch || "main",
                uploadedFilesCount: stagedClaim.staged.eligibleFileCount,
                uploadedFiles: null
            };
            commitShaResult = uploadResult.commitSha;
        } else {
            console.log("[ProjectCreation]", JSON.stringify({
                operationId: correlationId,
                stage: "TRANSFER_STARTED",
                projectId: projectRecord.id,
                totalFiles: extraction.files.length,
                elapsedMs: Date.now() - startTime
            }));
            if (stagedClaim && stagedOperationId) {
                uploadResult = await createProjectFromStagedUpload({
                    stagedUploadId,
                    stagedUpload: stagedClaim.staged,
                    userId: req.user.id,
                    operationId: stagedOperationId,
                    repoName: repoResult.name,
                    defaultBranch: repoResult.defaultBranch,
                    files: extraction.files,
                    onProgress: ({ completedFiles, totalFiles, completedBytes, totalBytes }) => {
                        console.log("[ProjectCreation]", JSON.stringify({
                            operationId: stagedOperationId,
                            stage: "TRANSFER_PROGRESS",
                            completedFiles,
                            totalFiles,
                            completedBytes,
                            totalBytes,
                            elapsedMs: Date.now() - startTime
                        }));
                    }
                });
            } else {
                uploadResult = await uploadFilesToRepository(
                    repoResult.name,
                    extraction.files,
                    repoResult.defaultBranch,
                    "Initial project upload via DeployMind",
                    {
                        operationId: stagedOperationId || null,
                        onProgress: ({ completedFiles, totalFiles, completedBytes, totalBytes }) => {
                            console.log("[ProjectCreation]", JSON.stringify({
                                operationId: stagedOperationId || null,
                                stage: "TRANSFER_PROGRESS",
                                completedFiles,
                                totalFiles,
                                completedBytes,
                                totalBytes,
                                elapsedMs: Date.now() - startTime
                            }));
                        }
                    }
                );
            }
        }
        commitShaResult = uploadResult.commitSha;
        if (stagedClaim && stagedOperationId) {
            await markStagedUploadCommitPrepared({
                staged: stagedClaim.staged,
                operationId: stagedOperationId,
                commitSha: uploadResult.commitSha,
                treeSha: uploadResult.treeSha || null
            });
        }

        // 6. Save successful commit SHA and mark project active
        projectRecord = await defaultProjectService.persistGitHubCommit({
            projectId: projectRecord.id,
            userId: req.user.id,
            role: req.user.role,
            commitSha: uploadResult.commitSha,
            defaultBranch: uploadResult.branch,
            status: "active"
        });
        console.log("[ProjectCreation]", JSON.stringify({
            operationId: correlationId,
            stage: "COMMIT_CREATED",
            projectId: projectRecord.id,
            commitSha: String(uploadResult.commitSha).slice(0, 12),
            elapsedMs: Date.now() - startTime
        }));

        // 6a. Persist Version 1 record atomically in project_versions
        let initialVersion = null;
        try {
            const versionResult = await createProjectVersion({
                projectId: projectRecord.id,
                userId: req.user.id,
                role: req.user.role,
                repositoryId: repoResult.repositoryId,
                commitSha: uploadResult.commitSha,
                previousCommitSha: null,
                treeSha: uploadResult.treeSha || null,
                branch: uploadResult.branch,
                source: "initial_upload",
                versionMessage: "Initial upload via DeployMind",
                uploadedZipFilename,
                uploadedFilesCount: uploadResult.uploadedFilesCount,
                metadata: detectedMetadata
            });
            initialVersion = versionResult.version;
            console.log("[ProjectCreation]", JSON.stringify({
                operationId: correlationId,
                stage: "VERSION_SAVED",
                projectId: projectRecord.id,
                versionNumber: initialVersion?.versionNumber || null,
                elapsedMs: Date.now() - startTime
            }));
        } catch (versionError) {
            console.warn(
                "[Upload] Version 1 persistence skipped:",
                versionError?.code || versionError?.name || "VersionError"
            );
            await Project.findOneAndUpdate(
                { _id: projectRecord.id },
                {
                    $set: {
                        "sourceUpdate.status": "db_pending",
                        "sourceUpdate.pendingCommitSha": uploadResult.commitSha,
                        "sourceUpdate.pendingTreeSha": uploadResult.treeSha || null,
                        "sourceUpdate.lastError": String(versionError?.message || "Version 1 persistence failed.").slice(0, 500)
                    }
                }
            ).catch(() => {});
        }

        // 6b. Persist deterministic framework/buildConfig on reused/pre-existing project records
        if (detectedMetadata && !reservedProjectCreated) {
            try {
                const withMeta = await defaultProjectService.persistProjectMetadata({
                    projectId: projectRecord.id,
                    userId: req.user.id,
                    role: req.user.role,
                    frameworkInfo: detectedMetadata
                });
                if (withMeta) {
                    projectRecord = withMeta;
                }
            } catch {
                // Non-fatal: GitHub upload and commit SHA already succeeded and are persisted
            }
        }

        responseStatus = repoResult.created ? 201 : 200;
        responseBody = {
            success: true,
            projectId: projectRecord.id,
            projectName: repoResult.name,
            uploadedZipFilename,
            extractionStatus: "extracted",
            repositoryCreationStatus: repoResult.creationStatus,
            repositoryId: repoResult.repositoryId,
            repositoryUrl: repoResult.url,
            visibility: repoResult.visibility,
            defaultBranch: uploadResult.branch,
            uploadedFilesCount: uploadResult.uploadedFilesCount,
            uploadedFiles: uploadResult.uploadedFiles,
            commitSha: uploadResult.commitSha,
            treeSha: uploadResult.treeSha || null,
            versionId: initialVersion ? initialVersion.id : null,
            versionNumber: initialVersion ? initialVersion.versionNumber : null,
            uploadStatus: "completed",
            detectedFramework: projectRecord.detectedFramework || null,
            projectType: projectRecord.projectType || null,
            language: projectRecord.language || null,
            buildConfig: projectRecord.buildConfig || {},
            durationMs: Date.now() - startTime
        };

        if (stagedClaim && stagedOperationId) {
            stagedConsumed = true;
            await markStagedUploadConsumed({
                staged: stagedClaim.staged,
                operationId: stagedOperationId,
                projectId: projectRecord.id,
                retryToken,
                resultSnapshot: responseBody,
                commitSha: commitShaResult,
                treeSha: uploadResult?.treeSha || null
            });
            console.log("[ProjectCreation]", JSON.stringify({
                operationId: correlationId,
                stage: "STAGING_CONSUMED",
                projectId: projectRecord.id,
                elapsedMs: Date.now() - startTime
            }));
            console.log("[ProjectCreation]", JSON.stringify({
                operationId: correlationId,
                stage: "COMPLETED",
                projectId: projectRecord.id,
                elapsedMs: Date.now() - startTime
            }));
        }
    } catch (error) {
        const durationMs = Date.now() - startTime;
        console.error("[ProjectCreation]", JSON.stringify({
            operationId: correlationId,
            stage: "FAILED",
            projectId: projectRecord ? String(projectRecord.id) : null,
            status: error?.status || null,
            code: error?.code || "PROJECT_UPLOAD_FAILED",
            elapsedMs: durationMs
        }));

        if (stagedClaim && stagedOperationId && !stagedConsumed) {
            try {
                await markStagedUploadFailed({
                    staged: stagedClaim.staged,
                    operationId: stagedOperationId,
                    error,
                    projectId: projectRecord ? projectRecord.id : null,
                    retryToken:
                        typeof retryToken === "string" && retryToken.trim()
                            ? retryToken
                            : null,
                    commitSha: commitShaResult,
                    treeSha: null
                });
            } catch {
                // Preserve the original project creation error.
            }
        }

        // Clean up a brand-new empty reservation if GitHub repo creation never happened
        if (reservedProjectCreated && projectRecord && !repoResult) {
            try {
                await defaultProjectService.removeEmptyReservedProject({
                    projectId: projectRecord.id,
                    userId: req.user.id
                });
            } catch {
                // Best-effort cleanup only; preserve the original error response
            }
        }

        // If repository was created/reused but upload or DB persistence failed, preserve repo and issue retry token
        if (repoResult) {
            if (repoPersisted && projectRecord && !commitShaResult) {
                try {
                    await defaultProjectService.markProjectUploadFailed({
                        projectId: projectRecord.id,
                        userId: req.user.id,
                        role: req.user.role
                    });
                } catch {
                    // Best-effort status update; still preserve original error and retry token
                }
            }

            retryToken = createRetryToken({
                org: repoResult.owner,
                name: repoResult.name,
                repositoryId: repoResult.repositoryId,
                projectId: projectRecord ? projectRecord.id : null,
                userId: req.user ? req.user.id : null,
                issuedAt: Date.now()
            });

            if (stagedClaim && stagedOperationId && !stagedConsumed) {
                try {
                    await markStagedUploadFailed({
                        staged: stagedClaim.staged,
                        operationId: stagedOperationId,
                        error,
                        projectId: projectRecord ? projectRecord.id : null,
                        retryToken,
                        commitSha: commitShaResult,
                        treeSha: null
                    });
                } catch {
                    // Preserve the original preserved-repository response.
                }
            }

            responseStatus = error.status || 502;
            responseBody = {
                success: false,
                code: error.code || "SOURCE_UPLOAD_FAILED",
                message: error.code === "DATABASE_PERSISTENCE_UNCERTAIN"
                    ? error.message
                    : `Repository "${repoResult.name}" was preserved, but source code upload failed: ${error.message}`,
                projectId: projectRecord ? projectRecord.id : null,
                projectName: repoResult.name,
                uploadedZipFilename,
                extractionStatus: extractionCompleted ? "extracted" : "failed",
                repositoryCreationStatus: repoResult.creationStatus,
                repositoryPreserved: true,
                repositoryId: repoResult.repositoryId,
                repositoryUrl: repoResult.url,
                visibility: repoResult.visibility,
                defaultBranch: repoResult.defaultBranch,
                uploadStatus: commitShaResult ? "completed_db_uncertain" : "failed",
                retryToken,
                durationMs
            };

            if (commitShaResult) {
                responseBody.commitSha = commitShaResult;
            }
            if (error.details !== undefined) {
                responseBody.details = error.details;
            }
        } else {
            responseStatus = error.status || 500;
            responseBody = {
                success: false,
                code: error.code || "PROJECT_UPLOAD_FAILED",
                message: error.message || "Project upload failed.",
                uploadedZipFilename,
                extractionStatus: extractionCompleted ? "extracted" : "failed",
                repositoryCreationStatus: "not_created",
                uploadStatus: "failed",
                durationMs
            };

            if (error.details !== undefined) {
                responseBody.details = error.details;
            }
        }
    } finally {
        if (!stagedUploadId || stagedConsumed) {
            await cleanupPaths(
                effectiveUploadDir || uploadDir,
                effectiveExtractDir || extractDir
            );
        }
    }
};

export const getProjectStagedUpload = async (req, res) => {
    try {
        const staged = await getStagedUploadStatus({
            uploadId: req.params.uploadId,
            userId: req.user.id
        });
        return res.status(200).json({
            success: true,
            stagedUpload: staged
        });
    } catch (error) {
        const status = error.status || 500;
        return res.status(status).json({
            success: false,
            code: error.code || "STAGED_UPLOAD_FAILED",
            message: error.message || "Unable to retrieve staged upload."
        });
    }
};

export const cancelProjectStagedUpload = async (req, res) => {
    try {
        const staged = await cancelStagedUpload({
            uploadId: req.params.uploadId,
            userId: req.user.id
        });
        return res.status(200).json({
            success: true,
            stagedUpload: staged
        });
    } catch (error) {
        const status = error.status || 500;
        return res.status(status).json({
            success: false,
            code: error.code || "STAGED_UPLOAD_FAILED",
            message: error.message || "Unable to cancel staged upload."
        });
    }

    return res.status(responseStatus).json(responseBody);
};

export const retryProjectSourceUpload = async (req, res) => {
    try {
        const project = req.project;
        if (!project || !project.id) {
            throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }
        if (!["repo_created", "upload_failed"].includes(project.status)) {
            throw new ValidationError(
                "Source upload cannot be retried in this project state.",
                409,
                "SOURCE_UPLOAD_NOT_RETRYABLE"
            );
        }

        const staged = await StagedUpload.findOne({
            userId: req.user.id,
            projectId: project._id || project.id
        }).sort({ updatedAt: -1 }).lean();

        if (!staged) {
            throw new ValidationError(
                "The temporary staged ZIP is unavailable. Upload the original ZIP again.",
                409,
                "SOURCE_UPLOAD_STAGING_EXPIRED"
            );
        }

        if (staged.status === "consuming") {
            const leaseValid =
                staged.lockExpiresAt &&
                new Date(staged.lockExpiresAt).getTime() > Date.now();
            if (leaseValid) {
                throw new ValidationError(
                    "The original source upload is still being processed.",
                    409,
                    "STAGED_UPLOAD_IN_PROGRESS"
                );
            }
        }

        req.body = {
            uploadId: staged.uploadId,
            projectId: String(project.id),
            name: project.name,
            visibility: project.visibility === "public" ? "public" : "private",
            description: project.description || "",
            buildConfig: project.buildConfig || {},
            retryToken: createRetryToken({
                org: process.env.GITHUB_ORG,
                name: project.github?.name || project.name,
                repositoryId: project.github?.repositoryId || null,
                projectId: String(project.id),
                userId: String(req.user.id),
                issuedAt: Date.now()
            })
        };

        return uploadProject(req, res);
    } catch (error) {
        const status = error.status || 500;
        return res.status(status).json({
            success: false,
            code: error.code || "SOURCE_UPLOAD_RETRY_FAILED",
            message: error.message || "Unable to retry source upload."
        });
    }
};

const SOURCE_UPDATE_LEASE_MS = 5 * 60 * 1000;
const UNTRUSTED_VERSION_FIELDS = new Set([
    "userId",
    "ownerId",
    "owner",
    "repoName",
    "repositoryId",
    "repositoryUrl",
    "visibility",
    "commitSha",
    "versionNumber",
    "serviceId",
    "cloudflareProjectId",
    "cloudflareProjectName"
]);

const loadAuthoritativeProjectForVersionOp = async (projectId, userId, role) => {
    const filter = { _id: projectId };
    if (role !== "admin") {
        filter.userId = userId;
    }
    return Project.findOne(filter)
        .select("sourceUpdate deploymentSettings latestVersionNumber latestVersionId github status deletion providers name detectedFramework projectType")
        .lean();
};

const logSafeVersionError = (stage, projectId, error) => {
    const safeInfo = {
        stage,
        projectId: projectId ? String(projectId) : null,
        errorName: error?.name || "Error",
        errorCode: error?.code ?? null,
        keyPattern: error?.keyPattern || null,
        message: String(error?.message || "Unknown version persistence error.").slice(0, 300)
    };
    console.error("[DeployMind][VersionPersistence]", JSON.stringify(safeInfo));
};

export const getUploadConfig = async (_req, res) =>
    res.status(200).json({
        success: true,
        limits: getPublicUploadLimits()
    });

export const listProjectVersions = async (req, res) => {
    try {
        const result = await getProjectVersions({
            projectId: req.project ? req.project.id : req.params.id,
            page: req.query?.page,
            limit: req.query?.limit
        });

        return res.status(200).json({
            success: true,
            projectId: req.project ? req.project.id : req.params.id,
            latestVersionNumber: req.project?.latestVersionNumber ?? 0,
            versions: result.versions,
            pagination: result.pagination
        });
    } catch (error) {
        return handleProjectError(res, error, "VERSION_LIST_FAILED", "Failed to load project versions.");
    }
};

export const getProjectVersion = async (req, res) => {
    try {
        const version = await getProjectVersionByNumber({
            projectId: req.project ? req.project.id : req.params.id,
            versionNumber: req.params.versionNumber
        });

        return res.status(200).json({
            success: true,
            projectId: req.project ? req.project.id : req.params.id,
            version
        });
    } catch (error) {
        return handleProjectError(res, error, "VERSION_FETCH_FAILED", "Failed to load project version.");
    }
};

/**
 * POST /api/projects/:id/versions
 * Replaces the managed GitHub source snapshot with an uploaded ZIP,
 * records a new immutable ProjectVersion inside project_versions,
 * and preserves existing repository, visibility, and hosting providers.
 * Never triggers a deployment.
 */
export const uploadProjectVersion = async (req, res) => {
    const startTime = Date.now();
    const uploadDir = req.uploadContext ? req.uploadContext.uploadDir : null;
    const extractDir = req.uploadContext ? req.uploadContext.extractDir : null;
    const project = req.project;
    let operationId = null;
    let gitHubCommitConfirmed = false;
    let confirmedCommitSha = null;

    try {
        if (!project || !project.id) {
            throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }

        if (project.status === "archived") {
            throw new ValidationError(
                "Archived projects cannot be updated. Restore the project first.",
                409,
                "PROJECT_ARCHIVED"
            );
        }

        if (project.status === "upload_failed" || project.status === "repo_created") {
            throw new ValidationError(
                "Initial project upload is incomplete. Complete the initial upload before adding a new version.",
                409,
                "INCOMPLETE_SOURCE_UPLOAD"
            );
        }

        if (project.deletion && ["processing", "partially_completed", "failed", "uncertain"].includes(project.deletion.cleanupStatus)) {
            throw new ValidationError(
                "Cannot update project source while deletion cleanup is in progress or unresolved.",
                409,
                "PROJECT_CLEANUP_PENDING"
            );
        }

        if (!project.github?.repositoryId || !project.github?.name || !project.github?.owner || !project.github?.lastCommitSha) {
            throw new ValidationError(
                "Project has no complete linked GitHub repository to update.",
                400,
                "MISSING_GITHUB_METADATA"
            );
        }

        const body = req.body && typeof req.body === "object" ? req.body : {};
        const untrusted = Object.keys(body).filter((k) => UNTRUSTED_VERSION_FIELDS.has(k));
        if (untrusted.length > 0) {
            throw new ValidationError(
                `Protected field(s) cannot be supplied: ${untrusted.join(", ")}.`,
                403,
                "PROTECTED_FIELD_NOT_ALLOWED"
            );
        }

        if (!req.file) {
            throw new ValidationError(
                "Missing ZIP file. Upload a .zip archive under form field 'file'.",
                400,
                "MISSING_ZIP_FILE"
            );
        }

        let expectedVersionNumber = null;
        if (body.expectedVersionNumber !== undefined && String(body.expectedVersionNumber).trim() !== "") {
            const parsed = Number(String(body.expectedVersionNumber).trim());
            if (!Number.isInteger(parsed) || parsed < 0) {
                throw new ValidationError(
                    "expectedVersionNumber must be a non-negative integer.",
                    400,
                    "INVALID_VERSION_NUMBER"
                );
            }
            expectedVersionNumber = parsed;
            if ((project.latestVersionNumber || 0) !== expectedVersionNumber) {
                throw new ValidationError(
                    `Version conflict: expected version ${expectedVersionNumber}, but current version is ${project.latestVersionNumber || 0}.`,
                    409,
                    "VERSION_CONFLICT"
                );
            }
        }

        const versionMessage = typeof body.message === "string" && body.message.trim()
            ? body.message.trim().slice(0, 240)
            : null;

        // 1. Validate & extract ZIP safely (credential scanning preserved)
        const extraction = await extractAndValidateZip(req.file.path, extractDir);
        const detectedMetadata = extractDeterministicProjectMetadata(extraction.files);

        // 2. Acquire atomic expiring-lease lock BEFORE calling GitHub
        // Verify project_versions schema compatibility BEFORE advancing GitHub branch!
        await assertVersionSchemaCompatible({ projectId: project.id });

        // ALWAYS read the raw MongoDB document — req.project.sourceUpdate is sanitized and strips pendingCommitSha!
        const rawProject = await loadAuthoritativeProjectForVersionOp(project.id, req.user.id, req.user.role);
        const now = new Date();
        const existingSourceUpdate = rawProject?.sourceUpdate || {};
        const existingLockExpiresAt = existingSourceUpdate.lockExpiresAt
            ? new Date(existingSourceUpdate.lockExpiresAt)
            : null;
        const existingLockExpired =
            existingSourceUpdate.status === "processing" &&
            (!existingLockExpiresAt || existingLockExpiresAt.getTime() <= now.getTime());

        if (
            existingSourceUpdate.status === "db_pending" ||
            (existingSourceUpdate.status === "failed" && existingSourceUpdate.pendingCommitSha) ||
            (existingLockExpired && existingSourceUpdate.pendingCommitSha)
        ) {
            throw new ValidationError(
                "A previous version update is pending completion. Complete the pending version save before uploading again.",
                409,
                "VERSION_PERSISTENCE_PENDING"
            );
        }

        if (existingLockExpired && !existingSourceUpdate.pendingCommitSha) {
            throw new ValidationError(
                "A previous version update ended unexpectedly. Check the update status before uploading again.",
                409,
                "SOURCE_UPDATE_UNCERTAIN"
            );
        }

        operationId = crypto.randomUUID();
        const lockAcquired = await Project.findOneAndUpdate(
            {
                _id: project.id,
                userId: req.user.id,
                status: "active",
                $and: [
                    {
                        $or: [
                            { "sourceUpdate.pendingCommitSha": null },
                            { "sourceUpdate.pendingCommitSha": { $exists: false } }
                        ]
                    },
                    {
                        $or: [
                            { "sourceUpdate.status": { $in: ["idle", "failed"] } },
                            { "sourceUpdate.status": { $exists: false } }
                        ]
                    }
                ]
            },
            {
                $set: {
                    "sourceUpdate.status": "processing",
                    "sourceUpdate.operationId": operationId,
                    "sourceUpdate.lockExpiresAt": new Date(now.getTime() + SOURCE_UPDATE_LEASE_MS),
                    "sourceUpdate.lastError": null
                }
            },
            { returnDocument: "after" }
        ).lean();

        if (!lockAcquired) {
            throw new ValidationError(
                "Another source update is currently in progress for this project. Please wait and try again.",
                409,
                "SOURCE_UPDATE_IN_PROGRESS"
            );
        }

        // 3. Complete snapshot replacement on GitHub (strictly outside MongoDB transactions)
        const snapshotResult = await replaceRepositorySnapshot({
            owner: project.github.owner,
            repoName: project.github.name,
            expectedRepositoryId: project.github.repositoryId,
            expectedCommitSha: project.github.lastCommitSha,
            defaultBranch: project.github.defaultBranch || "main",
            files: extraction.files,
            commitMessage: versionMessage || "Updated project upload via DeployMind",
            onCommitPrepared: async ({ commitSha, treeSha, previousCommitSha }) => {
                // Must succeed durably BEFORE advancing the GitHub branch HEAD
                const saved = await Project.findOneAndUpdate(
                    { _id: project.id, "sourceUpdate.operationId": operationId },
                    {
                        $set: {
                            "sourceUpdate.pendingCommitSha": commitSha,
                            "sourceUpdate.pendingTreeSha": treeSha,
                            "sourceUpdate.expectedCommitSha": previousCommitSha,
                            "sourceUpdate.expectedVersionNumber": project.latestVersionNumber || 0
                        }
                    },
                    { returnDocument: "after" }
                ).lean();
                if (!saved) {
                    throw new ValidationError(
                        "Failed to record recovery checkpoint before updating GitHub branch.",
                        503,
                        "SOURCE_UPDATE_CHECKPOINT_FAILED"
                    );
                }
            }
        });

        // 4. Identical source content -> release lock, NO commit, NO version increment
        if (snapshotResult.noChanges) {
            await Project.findOneAndUpdate(
                { _id: project.id, "sourceUpdate.operationId": operationId },
                {
                    $set: {
                        "sourceUpdate.status": "idle",
                        "sourceUpdate.lockExpiresAt": null,
                        "sourceUpdate.lastError": null
                    }
                }
            ).catch(() => {});

            return res.status(200).json({
                success: true,
                code: "NO_SOURCE_CHANGES",
                message: "No changes detected. Your project is already up to date.",
                projectId: project.id,
                versionNumber: project.latestVersionNumber || 0,
                commitSha: snapshotResult.commitSha,
                treeSha: snapshotResult.treeSha,
                durationMs: Date.now() - startTime
            });
        }

        gitHubCommitConfirmed = true;
        confirmedCommitSha = snapshotResult.commitSha;

        // 5. Persist immutable ProjectVersion + update Project atomically in a transaction
        const versionOutcome = await createProjectVersion({
            projectId: project.id,
            userId: req.user.id,
            role: req.user.role,
            repositoryId: project.github.repositoryId,
            commitSha: snapshotResult.commitSha,
            previousCommitSha: snapshotResult.previousCommitSha,
            treeSha: snapshotResult.treeSha,
            branch: snapshotResult.branch,
            source: "updated_upload",
            versionMessage,
            uploadedZipFilename: req.file.originalname,
            uploadedFilesCount: snapshotResult.uploadedFilesCount,
            metadata: detectedMetadata,
            expectedVersionNumber,
            operationId,
            clearSourceUpdateLock: true
        });

        // 6. Optional DeployMind-managed automatic deployment (strictly AFTER confirmed DB version save)
        const autoDeployConfig = rawProject?.deploymentSettings?.autoDeploy;
        const autoDeployResults = [];
        const autoDeployEnabled = Boolean(autoDeployConfig?.enabled);
        const configuredProviders = Array.isArray(autoDeployConfig?.providers)
            ? autoDeployConfig.providers.filter((p) => p === "render" || p === "cloudflare")
            : [];

        if (autoDeployEnabled && configuredProviders.length > 0 && versionOutcome.version?.versionNumber) {
            for (const targetProvider of configuredProviders) {
                let targetLockKey = null;
                try {
                    if (targetProvider === "render") {
                        const serviceId = rawProject.providers?.render?.serviceId;
                        if (!serviceId) {
                            autoDeployResults.push({
                                provider: "render",
                                triggered: false,
                                code: "HOSTING_TARGET_NOT_FOUND",
                                message: "No Render service is linked."
                            });
                            continue;
                        }
                        targetLockKey = `render:${serviceId}`;
                        if (activePublishUpdateLocks.has(targetLockKey) || hasActiveRenderDeploymentForTarget(serviceId)) {
                            autoDeployResults.push({
                                provider: "render",
                                triggered: false,
                                code: "DEPLOYMENT_IN_PROGRESS",
                                message: "A Render deployment is already running."
                            });
                            continue;
                        }
                        activePublishUpdateLocks.add(targetLockKey);

                        const serviceDetails = await getServiceDetails(serviceId);
                        const productionUrl =
                            rawProject.providers?.render?.liveUrl ||
                            serviceDetails?.serviceDetails?.url ||
                            null;
                        const deployResult = await triggerDeploy(serviceId, {
                            commitId: snapshotResult.commitSha
                        });
                        createOrUpdateRenderRecord({
                            serviceId,
                            deployId: deployResult.deployId,
                            buildId: deployResult.buildId,
                            projectId: project.id,
                            userId: req.user.id,
                            targetId: serviceId,
                            versionId: versionOutcome.version.id,
                            versionNumber: versionOutcome.version.versionNumber,
                            requestedCommitSha: snapshotResult.commitSha,
                            actualCommitSha: snapshotResult.commitSha,
                            projectName: project.name,
                            framework: detectedMetadata?.framework || project.detectedFramework || null,
                            githubRepoUrl: project.github.repositoryUrl || null,
                            repositoryId: project.github.repositoryId,
                            branch: snapshotResult.branch,
                            visibility: project.visibility || "private",
                            status: deployResult.status,
                            rawStatus: deployResult.rawStatus,
                            liveUrl: productionUrl,
                            productionUrl,
                            startedAt: new Date().toISOString()
                        });
                        startDeploymentMonitor(serviceId, deployResult.deployId);
                        autoDeployResults.push({
                            provider: "render",
                            triggered: true,
                            targetId: serviceId,
                            deployId: deployResult.deployId,
                            status: deployResult.status,
                            productionUrl,
                            exactCommitGuaranteed: true
                        });
                    } else if (targetProvider === "cloudflare") {
                        const cfProjectName = rawProject.providers?.cloudflare?.projectName;
                        if (!cfProjectName) {
                            autoDeployResults.push({
                                provider: "cloudflare",
                                triggered: false,
                                code: "HOSTING_TARGET_NOT_FOUND",
                                message: "No Cloudflare Pages project is linked."
                            });
                            continue;
                        }
                        targetLockKey = `cloudflare:${cfProjectName}`;
                        if (activePublishUpdateLocks.has(targetLockKey) || hasActiveCloudflareDeploymentForTarget(cfProjectName)) {
                            autoDeployResults.push({
                                provider: "cloudflare",
                                triggered: false,
                                code: "DEPLOYMENT_IN_PROGRESS",
                                message: "A Cloudflare Pages deployment is already running."
                            });
                            continue;
                        }
                        activePublishUpdateLocks.add(targetLockKey);

                        const cfProject = await getPagesProject(cfProjectName);
                        const productionBranch =
                            cfProject?.productionBranch ||
                            cfProject?.source?.config?.production_branch ||
                            snapshotResult.branch;
                        const productionUrl =
                            rawProject.providers?.cloudflare?.liveUrl ||
                            (cfProject?.subdomain ? `https://${cfProject.subdomain}` : null);
                        const deployResult = await triggerPagesDeployment(cfProjectName, {
                            branch: productionBranch
                        });
                        createOrUpdateCloudflareRecord({
                            cloudflareProjectId:
                                rawProject.providers?.cloudflare?.projectId ||
                                cfProject?.id ||
                                cfProjectName,
                            cloudflareProjectName: cfProjectName,
                            deployId: deployResult.deployId,
                            projectId: project.id,
                            userId: req.user.id,
                            targetId: cfProjectName,
                            versionId: versionOutcome.version.id,
                            versionNumber: versionOutcome.version.versionNumber,
                            requestedCommitSha: snapshotResult.commitSha,
                            actualCommitSha: deployResult.commitSha || null,
                            projectName: project.name,
                            framework: detectedMetadata?.framework || project.detectedFramework || null,
                            githubRepoUrl: project.github.repositoryUrl || null,
                            repositoryId: project.github.repositoryId,
                            branch: productionBranch,
                            visibility: project.visibility || "private",
                            status: deployResult.status || "queued",
                            rawStatus: deployResult.rawStatus || "queued:idle",
                            liveUrl: productionUrl,
                            productionUrl,
                            deploymentUrl: deployResult.url || null,
                            startedAt: new Date().toISOString()
                        });
                        startCloudflareDeploymentMonitor(cfProjectName, deployResult.deployId);
                        autoDeployResults.push({
                            provider: "cloudflare",
                            triggered: true,
                            targetId: cfProjectName,
                            deployId: deployResult.deployId,
                            status: deployResult.status || "queued",
                            productionUrl,
                            exactCommitGuaranteed: false
                        });
                    }
                } catch (deployErr) {
                    logSafeVersionError(`auto_deploy_${targetProvider}`, project.id, deployErr);
                    autoDeployResults.push({
                        provider: targetProvider,
                        triggered: false,
                        code: deployErr?.code || "AUTO_DEPLOY_FAILED",
                        message: String(deployErr?.message || "Failed to initiate automatic deployment.").slice(0, 200)
                    });
                } finally {
                    if (targetLockKey) {
                        activePublishUpdateLocks.delete(targetLockKey);
                    }
                }
            }
        }

        return res.status(201).json({
            success: true,
            message: "Project updated successfully.",
            projectId: project.id,
            versionId: versionOutcome.version.id,
            versionNumber: versionOutcome.version.versionNumber,
            commitSha: snapshotResult.commitSha,
            previousCommitSha: snapshotResult.previousCommitSha,
            treeSha: snapshotResult.treeSha,
            uploadedFilesCount: snapshotResult.uploadedFilesCount,
            removedFilesCount: snapshotResult.removedFilesCount,
            version: versionOutcome.version,
            autoDeploy: {
                enabled: autoDeployEnabled,
                triggered: autoDeployResults.some((r) => r.triggered),
                results: autoDeployResults
            },
            durationMs: Date.now() - startTime
        });
    } catch (error) {
        logSafeVersionError(
            gitHubCommitConfirmed ? "upload_db_persistence" : "upload_pre_persistence",
            project?.id,
            error
        );
        if (operationId) {
            await Project.findOneAndUpdate(
                { _id: project?.id, "sourceUpdate.operationId": operationId },
                {
                    $set: {
                        "sourceUpdate.status": gitHubCommitConfirmed ? "db_pending" : "failed",
                        "sourceUpdate.lockExpiresAt": null,
                        "sourceUpdate.pendingCommitSha": gitHubCommitConfirmed ? confirmedCommitSha : null,
                        "sourceUpdate.lastError": String(error?.message || "Source update failed.").slice(0, 500)
                    }
                }
            ).catch(() => {});
        }

        if (gitHubCommitConfirmed) {
            return res.status(503).json({
                success: false,
                code: "VERSION_PERSISTENCE_FAILED",
                message: "GitHub source snapshot was updated, but saving the version record failed. Do not re-upload blindly; reconcile persistence first.",
                projectId: project?.id,
                commitSha: confirmedCommitSha,
                durationMs: Date.now() - startTime
            });
        }

        return handleProjectError(res, error, "PROJECT_VERSION_UPLOAD_FAILED", "Failed to upload updated project version.");
    } finally {
        await cleanupPaths(uploadDir, extractDir);
    }
};

/**
 * POST /api/projects/:id/versions/reconcile
 * Safely reconciles an interrupted source update (status: "db_pending" / pendingCommitSha)
 * by verifying actual GitHub branch state before finalizing MongoDB version metadata.
 * Never repeats GitHub commits or clears uncertain state blindly.
 */
export const reconcileProjectVersion = async (req, res) => {
    try {
        const project = req.project;
        if (!project || !project.id) {
            throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }

        // CRITICAL: Read raw authoritative MongoDB document!
        // req.project comes from formatProjectResponse() which intentionally strips pendingCommitSha.
        const rawProject = await loadAuthoritativeProjectForVersionOp(
            project.id,
            req.user.id,
            req.user.role
        );
        if (!rawProject) {
            throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }

        const rawSourceUpdate = rawProject.sourceUpdate || {};
        const pendingCommitSha = rawSourceUpdate.pendingCommitSha || null;

        if (!pendingCommitSha) {
            const isUnresolvedState =
                rawSourceUpdate.status === "db_pending" ||
                rawSourceUpdate.status === "processing";
            if (isUnresolvedState) {
                throw new ValidationError(
                    "Recovery metadata is incomplete for this pending update. Check your GitHub repository or contact an administrator before uploading again.",
                    409,
                    "SOURCE_UPDATE_RECOVERY_INCOMPLETE"
                );
            }

            return res.status(200).json({
                success: true,
                reconciled: false,
                message: "No pending version persistence record found for this project.",
                latestVersionNumber: rawProject.latestVersionNumber || 0
            });
        }

        if (!rawProject.github?.repositoryId || !rawProject.github?.name) {
            throw new ValidationError(
                "Project is missing linked GitHub repository metadata.",
                400,
                "MISSING_GITHUB_METADATA"
            );
        }

        // Confirm repository still matches identity before reconciling
        const branch = rawProject.github.defaultBranch || "main";
        const repoInfo = await getRepository(rawProject.github.name);
        if (repoInfo.repositoryId && repoInfo.repositoryId !== rawProject.github.repositoryId) {
            throw new ValidationError(
                "Linked GitHub repository identity does not match stored metadata.",
                409,
                "REPOSITORY_IDENTITY_MISMATCH"
            );
        }

        // Verify actual GitHub branch HEAD before finalizing or releasing an interrupted operation
        const currentBranchHeadSha = await getBranchHeadSha(
            rawProject.github.name,
            repoInfo.defaultBranch || branch
        );

        const expectedCommitSha =
            rawSourceUpdate.expectedCommitSha || rawProject.github.lastCommitSha || null;
        if (currentBranchHeadSha && currentBranchHeadSha !== pendingCommitSha) {
            if (expectedCommitSha && currentBranchHeadSha === expectedCommitSha) {
                // GitHub branch never advanced to pendingCommitSha -> safe to clear failed checkpoint without creating a version
                await Project.findOneAndUpdate(
                    { _id: rawProject._id, "sourceUpdate.pendingCommitSha": pendingCommitSha },
                    {
                        $set: {
                            "sourceUpdate.status": "idle",
                            "sourceUpdate.operationId": null,
                            "sourceUpdate.lockExpiresAt": null,
                            "sourceUpdate.pendingCommitSha": null,
                            "sourceUpdate.pendingTreeSha": null,
                            "sourceUpdate.expectedCommitSha": null,
                            "sourceUpdate.expectedVersionNumber": null,
                            "sourceUpdate.operationType": null,
                            "sourceUpdate.targetVersionId": null,
                            "sourceUpdate.targetVersionNumber": null,
                            "sourceUpdate.lastError": null
                        }
                    }
                );
                return res.status(200).json({
                    success: true,
                    reconciled: false,
                    released: true,
                    message: "No new commit was applied on GitHub. Your project is ready to update again.",
                    latestVersionNumber: rawProject.latestVersionNumber || 0
                });
            }

            throw new ValidationError(
                "GitHub branch HEAD does not match the pending commit or expected base commit. Review the repository on GitHub before proceeding.",
                409,
                "EXTERNAL_REPOSITORY_CHANGES"
            );
        }

        const isRollbackRecovery = rawSourceUpdate.operationType === "rollback";
        const result = await reconcileVersionPersistence({
            projectId: rawProject._id,
            userId: req.user.id,
            role: req.user.role,
            repositoryId: rawProject.github.repositoryId,
            commitSha: pendingCommitSha,
            previousCommitSha: expectedCommitSha,
            treeSha: rawSourceUpdate.pendingTreeSha || null,
            branch: repoInfo.defaultBranch || branch,
            source: isRollbackRecovery
                ? "rollback"
                : (rawProject.latestVersionNumber || 0) === 0
                    ? "initial_upload"
                    : "updated_upload",
            restoredFromVersionId: isRollbackRecovery
                ? rawSourceUpdate.targetVersionId || null
                : null,
            versionMessage: isRollbackRecovery && rawSourceUpdate.targetVersionNumber
                ? `Restored from version ${rawSourceUpdate.targetVersionNumber}`
                : "Reconciled after interrupted database persistence"
        });

        return res.status(200).json({
            success: true,
            reconciled: true,
            alreadyPersisted: result.alreadyPersisted,
            projectId: String(rawProject._id),
            versionNumber: result.version.versionNumber,
            version: result.version
        });
    } catch (error) {
        logSafeVersionError("reconcile", req.project?.id, error);
        return handleProjectError(res, error, "VERSION_RECONCILE_FAILED", "Failed to reconcile pending version persistence.");
    }
};

const activePublishUpdateLocks = new Set();
const SUPPORTED_PUBLISH_PROVIDERS = new Set(["render", "cloudflare"]);

/**
 * POST /api/projects/:id/publish-update
 * Publishes the latest confirmed source version to an EXISTING hosting target
 * (Render service or Cloudflare Pages project), preserving service identity and
 * production website URL. Never creates duplicate repos, services, or versions.
 */
export const publishUpdatedProject = async (req, res) => {
    let lockKey = null;

    try {
        const project = req.project;
        if (!project || !project.id) {
            throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }

        const body = req.body && typeof req.body === "object" ? req.body : {};
        const provider = typeof body.provider === "string"
            ? body.provider.trim().toLowerCase()
            : "";

        if (!SUPPORTED_PUBLISH_PROVIDERS.has(provider)) {
            throw new ValidationError(
                "provider must be either 'render' or 'cloudflare'.",
                400,
                "INVALID_PROVIDER"
            );
        }

        if (project.status !== "active") {
            throw new ValidationError(
                project.status === "archived"
                    ? "Archived projects cannot be published. Restore the project first."
                    : "This project is not ready for publishing.",
                409,
                project.status === "archived" ? "PROJECT_ARCHIVED" : "PROJECT_NOT_ACTIVE"
            );
        }

        if (
            project.deletion &&
            ["processing", "partially_completed", "failed", "uncertain"].includes(project.deletion.cleanupStatus)
        ) {
            throw new ValidationError(
                "Cannot publish while deletion cleanup is in progress or unresolved.",
                409,
                "PROJECT_CLEANUP_PENDING"
            );
        }

        if (
            project.sourceUpdate &&
            (["processing", "db_pending"].includes(project.sourceUpdate.status) ||
                Boolean(project.sourceUpdate.isBusy || project.sourceUpdate.requiresRecovery))
        ) {
            throw new ValidationError(
                "Complete or wait for the pending version update before publishing.",
                409,
                "SOURCE_UPDATE_IN_PROGRESS"
            );
        }

        const latestVersionNumber = Number.isInteger(project.latestVersionNumber)
            ? project.latestVersionNumber
            : 0;

        if (body.expectedVersionNumber !== undefined && body.expectedVersionNumber !== null) {
            const expected = Number(body.expectedVersionNumber);
            if (!Number.isInteger(expected) || expected < 0) {
                throw new ValidationError(
                    "expectedVersionNumber must be a non-negative integer.",
                    400,
                    "INVALID_VERSION_NUMBER"
                );
            }
            if (expected !== latestVersionNumber) {
                throw new ValidationError(
                    `Version conflict: expected version ${expected}, but latest saved version is ${latestVersionNumber}.`,
                    409,
                    "VERSION_CONFLICT"
                );
            }
        }

        // Check framework compatibility authoritatively on backend
        const compat = evaluateProjectCompatibility({
            framework: project.detectedFramework ?? null,
            projectType: project.projectType ?? null
        });
        const providerCompat = compat?.providers?.[provider];
        if (providerCompat && !providerCompat.supported) {
            throw new ValidationError(
                providerCompat.reason || `Publishing to ${provider} is not supported for this project.`,
                400,
                "UNSUPPORTED_PROVIDER"
            );
        }

        if (!project.github?.repositoryId || !project.github?.name || !project.github?.lastCommitSha) {
            throw new ValidationError(
                "Project is missing linked GitHub repository metadata.",
                400,
                "MISSING_GITHUB_METADATA"
            );
        }

        // Load authoritative version record when tracked (latestVersionNumber > 0)
        let versionDoc = null;
        if (latestVersionNumber > 0) {
            versionDoc = await getProjectVersionByNumber({
                projectId: project.id,
                versionNumber: latestVersionNumber
            });
            if (!versionDoc || versionDoc.commitSha !== project.github.lastCommitSha) {
                throw new ValidationError(
                    "Stored latest version commit does not match the project's current commit.",
                    409,
                    "VERSION_COMMIT_MISMATCH"
                );
            }
        }

        const trustedCommitSha = versionDoc?.commitSha || project.github.lastCommitSha;
        const branch = versionDoc?.branch || project.github.defaultBranch || "main";

        // Verify GitHub repository identity and branch HEAD match trusted commit
        const repoInfo = await getRepository(project.github.name);
        if (repoInfo.repositoryId && repoInfo.repositoryId !== project.github.repositoryId) {
            throw new ValidationError(
                "Linked GitHub repository identity does not match stored project metadata.",
                409,
                "REPOSITORY_IDENTITY_MISMATCH"
            );
        }

        const headCommitSha = await getBranchHeadSha(
            project.github.name,
            repoInfo.defaultBranch || branch
        );
        if (headCommitSha && headCommitSha !== trustedCommitSha) {
            throw new ValidationError(
                "Your GitHub repository changed outside DeployMind. Review those changes before publishing.",
                409,
                "EXTERNAL_REPOSITORY_CHANGES"
            );
        }

        if (provider === "render") {
            const serviceId = project.providers?.render?.serviceId;
            if (!serviceId) {
                throw new ValidationError(
                    "No existing Render service is linked to this project.",
                    404,
                    "HOSTING_TARGET_NOT_FOUND"
                );
            }

            lockKey = `render:${serviceId}`;
            if (activePublishUpdateLocks.has(lockKey) || hasActiveRenderDeploymentForTarget(serviceId)) {
                throw new ValidationError(
                    "A deployment is already in progress for this Render service.",
                    409,
                    "DEPLOYMENT_IN_PROGRESS"
                );
            }
            activePublishUpdateLocks.add(lockKey);

            // Confirm service still exists and belongs to this workspace (never creates a new service)
            const serviceDetails = await getServiceDetails(serviceId);
            const productionUrl =
                project.providers?.render?.liveUrl ||
                serviceDetails?.serviceDetails?.url ||
                null;

            const deployResult = await triggerDeploy(serviceId, {
                commitId: trustedCommitSha
            });

            createOrUpdateRenderRecord({
                serviceId,
                deployId: deployResult.deployId,
                buildId: deployResult.buildId,
                projectId: project.id,
                userId: req.user.id,
                targetId: serviceId,
                versionId: versionDoc?.id || null,
                versionNumber: latestVersionNumber || null,
                requestedCommitSha: trustedCommitSha,
                actualCommitSha: trustedCommitSha,
                projectName: project.name,
                framework: project.detectedFramework || null,
                githubRepoUrl: project.github.repositoryUrl || null,
                repositoryId: project.github.repositoryId,
                branch,
                visibility: project.visibility || "private",
                status: deployResult.status,
                rawStatus: deployResult.rawStatus,
                liveUrl: productionUrl,
                productionUrl,
                startedAt: new Date().toISOString()
            });

            startDeploymentMonitor(serviceId, deployResult.deployId);

            return res.status(202).json({
                success: true,
                provider: "render",
                projectId: project.id,
                targetId: serviceId,
                serviceId,
                deployId: deployResult.deployId,
                status: deployResult.status,
                rawStatus: deployResult.rawStatus,
                versionId: versionDoc?.id || null,
                versionNumber: latestVersionNumber || null,
                requestedCommitSha: trustedCommitSha,
                exactCommitGuaranteed: true,
                liveUrl: productionUrl,
                productionUrl,
                reusedExistingTarget: true
            });
        }

        // Cloudflare Pages existing project reuse
        const cfProjectName = project.providers?.cloudflare?.projectName;
        if (!cfProjectName) {
            throw new ValidationError(
                "No existing Cloudflare Pages project is linked to this project.",
                404,
                "HOSTING_TARGET_NOT_FOUND"
            );
        }

        lockKey = `cloudflare:${cfProjectName}`;
        if (activePublishUpdateLocks.has(lockKey) || hasActiveCloudflareDeploymentForTarget(cfProjectName)) {
            throw new ValidationError(
                "A deployment is already in progress for this Cloudflare Pages project.",
                409,
                "DEPLOYMENT_IN_PROGRESS"
            );
        }
        activePublishUpdateLocks.add(lockKey);

        // Confirm project still exists (never silently recreates a Pages project)
        const cfProject = await getPagesProject(cfProjectName);
        const productionBranch =
            cfProject?.productionBranch ||
            cfProject?.source?.config?.production_branch ||
            branch;
        const productionUrl =
            project.providers?.cloudflare?.liveUrl ||
            (cfProject?.subdomain ? `https://${cfProject.subdomain}` : null);

        const deployResult = await triggerPagesDeployment(cfProjectName, {
            branch: productionBranch
        });

        createOrUpdateCloudflareRecord({
            cloudflareProjectId:
                project.providers?.cloudflare?.projectId ||
                cfProject?.id ||
                cfProjectName,
            cloudflareProjectName: cfProjectName,
            deployId: deployResult.deployId,
            projectId: project.id,
            userId: req.user.id,
            targetId: cfProjectName,
            versionId: versionDoc?.id || null,
            versionNumber: latestVersionNumber || null,
            requestedCommitSha: trustedCommitSha,
            actualCommitSha: deployResult.commitSha || null,
            projectName: project.name,
            framework: project.detectedFramework || null,
            githubRepoUrl: project.github.repositoryUrl || null,
            repositoryId: project.github.repositoryId,
            branch: productionBranch,
            visibility: project.visibility || "private",
            status: deployResult.status || "queued",
            rawStatus: deployResult.rawStatus || "queued:idle",
            liveUrl: productionUrl,
            productionUrl,
            deploymentUrl: deployResult.url || null,
            startedAt: new Date().toISOString()
        });

        startCloudflareDeploymentMonitor(cfProjectName, deployResult.deployId);

        return res.status(202).json({
            success: true,
            provider: "cloudflare",
            projectId: project.id,
            targetId: cfProjectName,
            cloudflareProjectName: cfProjectName,
            deployId: deployResult.deployId,
            status: deployResult.status || "queued",
            rawStatus: deployResult.rawStatus || "queued:idle",
            versionId: versionDoc?.id || null,
            versionNumber: latestVersionNumber || null,
            requestedCommitSha: trustedCommitSha,
            exactCommitGuaranteed: false,
            liveUrl: productionUrl,
            productionUrl,
            deploymentUrl: deployResult.url || null,
            reusedExistingTarget: true
        });
    } catch (error) {
        return handleProjectError(
            res,
            error,
            "PUBLISH_UPDATE_FAILED",
            "Failed to publish updated project version."
        );
    } finally {
        if (lockKey) {
            activePublishUpdateLocks.delete(lockKey);
        }
    }
};

/**
 * POST /api/projects/:id/versions/:versionNumber/restore
 * Restores a previous historical source version as a NEW immutable ProjectVersion
 * using GitHub's Git Data API (snapshot-based, non-forced, full history preserved).
 */
export const restoreProjectVersion = async (req, res) => {
    const project = req.project;
    let operationId = null;
    let gitHubCommitConfirmed = false;
    let confirmedCommitSha = null;

    try {
        if (!project || !project.id) {
            throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }

        const body = req.body && typeof req.body === "object" ? req.body : {};
        const untrusted = Object.keys(body).filter((k) => UNTRUSTED_VERSION_FIELDS.has(k));
        if (untrusted.length > 0) {
            throw new ValidationError(
                `Protected field(s) cannot be supplied: ${untrusted.join(", ")}.`,
                403,
                "PROTECTED_FIELD_NOT_ALLOWED"
            );
        }

        if (project.status !== "active") {
            throw new ValidationError(
                project.status === "archived"
                    ? "Archived projects cannot be restored to an earlier version. Restore the project first."
                    : "This project is not ready for version restoration.",
                409,
                project.status === "archived" ? "PROJECT_ARCHIVED" : "PROJECT_NOT_ACTIVE"
            );
        }

        if (
            project.deletion &&
            ["processing", "partially_completed", "failed", "uncertain"].includes(project.deletion.cleanupStatus)
        ) {
            throw new ValidationError(
                "Cannot restore version while deletion cleanup is in progress or unresolved.",
                409,
                "PROJECT_CLEANUP_PENDING"
            );
        }

        // Prevent restore during active deployment on linked hosting targets
        if (
            (project.providers?.render?.serviceId &&
                hasActiveRenderDeploymentForTarget(project.providers.render.serviceId)) ||
            (project.providers?.cloudflare?.projectName &&
                hasActiveCloudflareDeploymentForTarget(project.providers.cloudflare.projectName))
        ) {
            throw new ValidationError(
                "Wait for the active deployment to finish before restoring a previous version.",
                409,
                "DEPLOYMENT_IN_PROGRESS"
            );
        }

        const targetVersionNumber = Number(req.params.versionNumber);
        if (!Number.isInteger(targetVersionNumber) || targetVersionNumber < 1) {
            throw new ValidationError(
                "Target version number must be a positive integer.",
                400,
                "INVALID_VERSION_NUMBER"
            );
        }

        const currentVersionNumber = Number.isInteger(project.latestVersionNumber)
            ? project.latestVersionNumber
            : 0;

        const expectedVersionNumber = Number(body.expectedVersionNumber);
        if (!Number.isInteger(expectedVersionNumber) || expectedVersionNumber < 0) {
            throw new ValidationError(
                "expectedVersionNumber is required and must be a non-negative integer.",
                400,
                "INVALID_VERSION_NUMBER"
            );
        }

        if (expectedVersionNumber !== currentVersionNumber) {
            throw new ValidationError(
                `Version conflict: expected version ${expectedVersionNumber}, but current version is ${currentVersionNumber}.`,
                409,
                "VERSION_CONFLICT"
            );
        }

        if (targetVersionNumber === currentVersionNumber) {
            throw new ValidationError(
                `Version ${targetVersionNumber} is already the current version.`,
                409,
                "VERSION_ALREADY_CURRENT"
            );
        }

        if (!project.github?.repositoryId || !project.github?.name || !project.github?.owner || !project.github?.lastCommitSha) {
            throw new ValidationError(
                "Project is missing complete linked GitHub repository metadata.",
                400,
                "MISSING_GITHUB_METADATA"
            );
        }

        // Load authoritative historical version belonging to this project
        const targetVersion = await getProjectVersionByNumber({
            projectId: project.id,
            versionNumber: targetVersionNumber
        });
        if (!targetVersion || targetVersion.repositoryId !== project.github.repositoryId) {
            throw new ValidationError(
                "Requested version does not belong to this project's linked repository.",
                404,
                "HISTORICAL_SOURCE_UNAVAILABLE"
            );
        }

        // Acquire atomic expiring-lease lock BEFORE calling GitHub (read raw MongoDB sourceUpdate!)
        await assertVersionSchemaCompatible({ projectId: project.id });
        const rawProject = await loadAuthoritativeProjectForVersionOp(project.id, req.user.id, req.user.role);
        const now = new Date();
        const existingSourceUpdate = rawProject?.sourceUpdate || {};
        if (
            existingSourceUpdate.status === "db_pending" ||
            (existingSourceUpdate.status === "failed" && existingSourceUpdate.pendingCommitSha)
        ) {
            throw new ValidationError(
                "A previous version update is pending completion. Complete it before restoring another version.",
                409,
                "VERSION_PERSISTENCE_PENDING"
            );
        }

        operationId = crypto.randomUUID();
        const lockAcquired = await Project.findOneAndUpdate(
            {
                _id: project.id,
                userId: req.user.id,
                status: "active",
                $and: [
                    {
                        $or: [
                            { "sourceUpdate.pendingCommitSha": null },
                            { "sourceUpdate.pendingCommitSha": { $exists: false } }
                        ]
                    },
                    {
                        $or: [
                            { "sourceUpdate.status": { $in: ["idle", "failed"] } },
                            { "sourceUpdate.status": { $exists: false } }
                        ]
                    }
                ]
            },
            {
                $set: {
                    "sourceUpdate.status": "processing",
                    "sourceUpdate.operationId": operationId,
                    "sourceUpdate.operationType": "rollback",
                    "sourceUpdate.targetVersionId": targetVersion.id,
                    "sourceUpdate.targetVersionNumber": targetVersion.versionNumber,
                    "sourceUpdate.lockExpiresAt": new Date(now.getTime() + SOURCE_UPDATE_LEASE_MS),
                    "sourceUpdate.lastError": null
                }
            },
            { returnDocument: "after" }
        ).lean();

        if (!lockAcquired) {
            throw new ValidationError(
                "Another source update is currently in progress for this project.",
                409,
                "SOURCE_UPDATE_IN_PROGRESS"
            );
        }

        const versionMessage = `Restored from version ${targetVersion.versionNumber}`;
        const snapshotResult = await restoreRepositorySnapshot({
            owner: project.github.owner,
            repoName: project.github.name,
            expectedRepositoryId: project.github.repositoryId,
            expectedCommitSha: project.github.lastCommitSha,
            historicalCommitSha: targetVersion.commitSha,
            historicalTreeSha: targetVersion.treeSha || null,
            defaultBranch: project.github.defaultBranch || "main",
            commitMessage: versionMessage,
            onCommitPrepared: async ({ commitSha, treeSha, previousCommitSha }) => {
                const saved = await Project.findOneAndUpdate(
                    { _id: project.id, "sourceUpdate.operationId": operationId },
                    {
                        $set: {
                            "sourceUpdate.pendingCommitSha": commitSha,
                            "sourceUpdate.pendingTreeSha": treeSha,
                            "sourceUpdate.expectedCommitSha": previousCommitSha,
                            "sourceUpdate.expectedVersionNumber": currentVersionNumber
                        }
                    },
                    { returnDocument: "after" }
                ).lean();
                if (!saved) {
                    throw new ValidationError(
                        "Failed to save recovery checkpoint before updating GitHub branch.",
                        503,
                        "SOURCE_UPDATE_CHECKPOINT_FAILED"
                    );
                }
            }
        });

        if (snapshotResult.noChanges) {
            await Project.findOneAndUpdate(
                { _id: project.id, "sourceUpdate.operationId": operationId },
                {
                    $set: {
                        "sourceUpdate.status": "idle",
                        "sourceUpdate.operationId": null,
                        "sourceUpdate.operationType": null,
                        "sourceUpdate.targetVersionId": null,
                        "sourceUpdate.targetVersionNumber": null,
                        "sourceUpdate.lockExpiresAt": null,
                        "sourceUpdate.lastError": null
                    }
                }
            ).catch(() => {});

            return res.status(200).json({
                success: true,
                code: "NO_SOURCE_CHANGES",
                message: `Your project files already match version ${targetVersion.versionNumber}.`,
                projectId: project.id,
                versionNumber: currentVersionNumber,
                commitSha: snapshotResult.commitSha,
                treeSha: snapshotResult.treeSha
            });
        }

        gitHubCommitConfirmed = true;
        confirmedCommitSha = snapshotResult.commitSha;

        const versionOutcome = await createProjectVersion({
            projectId: project.id,
            userId: req.user.id,
            role: req.user.role,
            repositoryId: project.github.repositoryId,
            commitSha: snapshotResult.commitSha,
            previousCommitSha: snapshotResult.previousCommitSha,
            treeSha: snapshotResult.treeSha,
            branch: snapshotResult.branch,
            source: "rollback",
            restoredFromVersionId: targetVersion.id,
            versionMessage,
            metadata: {
                framework: targetVersion.detectedFramework || null,
                programmingLanguage: targetVersion.language || null,
                projectType: targetVersion.projectType || null
            },
            expectedVersionNumber,
            operationId,
            clearSourceUpdateLock: true
        });

        return res.status(201).json({
            success: true,
            message: "Project version restored successfully",
            projectId: project.id,
            restoredFromVersionNumber: targetVersion.versionNumber,
            versionNumber: versionOutcome.version.versionNumber,
            versionId: versionOutcome.version.id,
            commitSha: snapshotResult.commitSha,
            previousCommitSha: snapshotResult.previousCommitSha,
            treeSha: snapshotResult.treeSha,
            version: versionOutcome.version
        });
    } catch (error) {
        logSafeVersionError(
            gitHubCommitConfirmed ? "restore_db_persistence" : "restore_pre_persistence",
            project?.id,
            error
        );
        if (operationId) {
            await Project.findOneAndUpdate(
                { _id: project?.id, "sourceUpdate.operationId": operationId },
                {
                    $set: {
                        "sourceUpdate.status": gitHubCommitConfirmed ? "db_pending" : "failed",
                        "sourceUpdate.lockExpiresAt": null,
                        "sourceUpdate.pendingCommitSha": gitHubCommitConfirmed ? confirmedCommitSha : null,
                        "sourceUpdate.lastError": String(error?.message || "Version restoration failed.").slice(0, 500)
                    }
                }
            ).catch(() => {});
        }

        if (gitHubCommitConfirmed) {
            return res.status(503).json({
                success: false,
                code: "VERSION_PERSISTENCE_FAILED",
                message: "GitHub source was restored, but saving the new version record failed. Complete the pending version save instead of restoring again.",
                projectId: project?.id,
                commitSha: confirmedCommitSha
            });
        }

        return handleProjectError(
            res,
            error,
            "VERSION_RESTORE_FAILED",
            "Failed to restore project version."
        );
    }
};

/**
 * PATCH /api/projects/:id/deployment-settings
 * Updates DeployMind-managed automatic deployment preferences for existing linked
 * hosting providers only. Never accepts client-supplied service IDs or credentials.
 */
export const updateDeploymentSettings = async (req, res) => {
    try {
        const project = req.project;
        if (!project || !project.id) {
            throw new ValidationError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }

        const body = req.body && typeof req.body === "object" ? req.body : {};
        if (typeof body.autoDeploy !== "boolean") {
            throw new ValidationError(
                "autoDeploy must be a boolean.",
                400,
                "INVALID_DEPLOYMENT_SETTINGS"
            );
        }

        const linkedProviders = new Set();
        if (project.providers?.render?.serviceId) linkedProviders.add("render");
        if (project.providers?.cloudflare?.projectName) linkedProviders.add("cloudflare");

        let selectedProviders = [];
        if (body.autoDeploy) {
            if (!Array.isArray(body.providers) || body.providers.length === 0) {
                throw new ValidationError(
                    "Select at least one connected hosting provider to enable automatic deployment.",
                    400,
                    "INVALID_DEPLOYMENT_SETTINGS"
                );
            }
            const unique = new Set();
            for (const p of body.providers) {
                const normalized = typeof p === "string" ? p.trim().toLowerCase() : "";
                if (!SUPPORTED_PUBLISH_PROVIDERS.has(normalized)) {
                    throw new ValidationError(
                        `Unsupported provider: ${p}.`,
                        400,
                        "INVALID_PROVIDER"
                    );
                }
                if (!linkedProviders.has(normalized)) {
                    throw new ValidationError(
                        `Hosting provider "${normalized}" is not connected to this project.`,
                        400,
                        "HOSTING_TARGET_NOT_FOUND"
                    );
                }
                unique.add(normalized);
            }
            selectedProviders = [...unique];
        } else if (Array.isArray(body.providers)) {
            selectedProviders = body.providers
                .map((p) => (typeof p === "string" ? p.trim().toLowerCase() : ""))
                .filter((p) => linkedProviders.has(p));
        }

        const updated = await Project.findOneAndUpdate(
            {
                _id: project.id,
                ...(req.user.role === "admin" ? {} : { userId: req.user.id })
            },
            {
                $set: {
                    "deploymentSettings.autoDeploy.enabled": body.autoDeploy,
                    "deploymentSettings.autoDeploy.providers": selectedProviders,
                    "deploymentSettings.autoDeploy.updatedAt": new Date()
                }
            },
            { returnDocument: "after" }
        ).lean();

        return res.status(200).json({
            success: true,
            message: body.autoDeploy
                ? "Automatic deployment enabled."
                : "Automatic deployment disabled.",
            deploymentSettings: {
                autoDeploy: {
                    enabled: Boolean(updated?.deploymentSettings?.autoDeploy?.enabled),
                    providers: updated?.deploymentSettings?.autoDeploy?.providers || [],
                    updatedAt: updated?.deploymentSettings?.autoDeploy?.updatedAt ?? null
                }
            }
        });
    } catch (error) {
        return handleProjectError(
            res,
            error,
            "DEPLOYMENT_SETTINGS_UPDATE_FAILED",
            "Failed to update automatic deployment settings."
        );
    }
};
