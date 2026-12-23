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
    deleteRepository as deleteGitHubRepository
} from "../services/github.service.js";
import { deleteRenderService } from "../services/render.service.js";
import { deleteCloudflareProject } from "../services/cloudflare.service.js";
import { validateDeleteProjectInput } from "../utils/projectValidation.utils.js";
import { analyzeProjectRuleFirst } from "../services/ruleBasedAnalysis.service.js";
import { createProjectAnalyzeHandler } from "../utils/analysisController.utils.js";
import { scanProjectFiles } from "../services/rule-based/projectScanner.service.js";
import { detectPackageManager } from "../services/rule-based/packageManagerDetector.service.js";
import { evaluateFrameworkRules } from "../services/rule-based/frameworkRules.registry.js";
import { generateDeploymentConfig } from "../services/rule-based/configGenerator.service.js";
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
    ruleBasedMode: true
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
    const uploadDir = req.uploadContext ? req.uploadContext.uploadDir : null;
    const extractDir = req.uploadContext ? req.uploadContext.extractDir : null;

    let extractionCompleted = false;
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

        if (!req.file) {
            throw new ValidationError(
                "Missing ZIP file. Upload a .zip archive under form field 'file'.",
                400,
                "MISSING_ZIP_FILE"
            );
        }

        const rawName = req.body && typeof req.body.name === "string"
            ? req.body.name.trim()
            : "";

        if (!isValidRepoName(rawName)) {
            throw new ValidationError(
                "Invalid repository name. Use 1-100 letters, numbers, '.', '_' or '-' (cannot be '.', '..' or end with '.git').",
                400,
                "INVALID_REPOSITORY_NAME"
            );
        }

        const visibility = normalizeVisibility(req.body ? req.body.visibility : undefined);
        const description = req.body && typeof req.body.description === "string"
            ? req.body.description.trim()
            : null;
        const requestedProjectId = req.body && typeof req.body.projectId === "string" && req.body.projectId.trim()
            ? req.body.projectId.trim()
            : null;
        const retryToken = (req.body && typeof req.body.retryToken === "string" && req.body.retryToken.trim())
            || req.get("x-retry-token")
            || null;

        // 1. Validate & extract ZIP before creating a project record or GitHub repository
        const extraction = await extractAndValidateZip(req.file.path, extractDir);
        extractionCompleted = true;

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
            frameworkInfo: detectedMetadata
        });
        projectRecord = reserved.project;
        reservedProjectCreated = reserved.created;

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
        repoResult = await prepareRepositoryForUpload(rawName, visibility, retryToken);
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

        // 5. Upload extracted files in a single commit
        const uploadResult = await uploadFilesToRepository(
            repoResult.name,
            extraction.files,
            repoResult.defaultBranch,
            "Initial project upload via DeployMind"
        );
        commitShaResult = uploadResult.commitSha;

        // 6. Save successful commit SHA and mark project active
        projectRecord = await defaultProjectService.persistGitHubCommit({
            projectId: projectRecord.id,
            userId: req.user.id,
            role: req.user.role,
            commitSha: uploadResult.commitSha,
            defaultBranch: uploadResult.branch,
            status: "active"
        });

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
            uploadedZipFilename: req.file.originalname,
            extractionStatus: "extracted",
            repositoryCreationStatus: repoResult.creationStatus,
            repositoryId: repoResult.repositoryId,
            repositoryUrl: repoResult.url,
            visibility: repoResult.visibility,
            defaultBranch: uploadResult.branch,
            uploadedFilesCount: uploadResult.uploadedFilesCount,
            uploadedFiles: uploadResult.uploadedFiles,
            commitSha: uploadResult.commitSha,
            uploadStatus: "completed",
            detectedFramework: projectRecord.detectedFramework || null,
            projectType: projectRecord.projectType || null,
            language: projectRecord.language || null,
            buildConfig: projectRecord.buildConfig || {},
            durationMs: Date.now() - startTime
        };
    } catch (error) {
        const durationMs = Date.now() - startTime;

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

            const retryToken = createRetryToken({
                org: repoResult.owner,
                name: repoResult.name,
                repositoryId: repoResult.repositoryId,
                projectId: projectRecord ? projectRecord.id : null,
                userId: req.user ? req.user.id : null,
                issuedAt: Date.now()
            });

            responseStatus = error.status || 502;
            responseBody = {
                success: false,
                code: error.code || "SOURCE_UPLOAD_FAILED",
                message: error.code === "DATABASE_PERSISTENCE_UNCERTAIN"
                    ? error.message
                    : `Repository "${repoResult.name}" was preserved, but source code upload failed: ${error.message}`,
                projectId: projectRecord ? projectRecord.id : null,
                projectName: repoResult.name,
                uploadedZipFilename: req.file ? req.file.originalname : null,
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
                uploadedZipFilename: req.file ? req.file.originalname : null,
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
        await cleanupPaths(uploadDir, extractDir);
    }

    return res.status(responseStatus).json(responseBody);
};
