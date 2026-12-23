import express from "express";

import { authenticateUser } from "../middleware/auth.middleware.js";
import { authorizeRoles } from "../middleware/role.middleware.js";
import { isValidRepoName } from "../utils/fileValidator.js";
import {
    testConnection,
    listRepositories,
    getRepository,
    createRepository
} from "../services/github.service.js";
import * as defaultProjectService from "../services/project.service.js";

const router = express.Router();

const handleRouteError = (res, error) => {
    const status = error.status || 500;
    const payload = {
        success: false,
        code: error.code || "INTERNAL_ERROR",
        message: error.message || "Internal server error"
    };

    if (error.details !== undefined) {
        payload.details = error.details;
    }

    return res.status(status).json(payload);
};

// Test connection (admin only)
router.get("/test", authenticateUser, authorizeRoles("admin"), async (req, res) => {
    try {
        const result = await testConnection();
        return res.status(200).json(result);
    } catch (error) {
        return handleRouteError(res, error);
    }
});

// List organization repositories (admins see all; ordinary users see only repos linked to their own projects)
router.get("/repos", authenticateUser, async (req, res) => {
    try {
        if (req.user.role === "admin") {
            const result = await listRepositories();
            return res.status(200).json(result);
        }

        const owned = await defaultProjectService.listOwnedGitHubRepos({ userId: req.user.id });
        if (owned.count === 0) {
            const org = process.env.GITHUB_ORG ? process.env.GITHUB_ORG.trim() : null;
            return res.status(200).json({
                success: true,
                organization: org,
                count: 0,
                repositories: []
            });
        }

        const all = await listRepositories();
        const filtered = all.repositories.filter((repo) => (
            owned.repoIds.has(repo.repositoryId) ||
            (typeof repo.name === "string" && owned.repoNames.has(repo.name.toLowerCase()))
        ));

        return res.status(200).json({
            success: true,
            organization: all.organization,
            count: filtered.length,
            repositories: filtered
        });
    } catch (error) {
        return handleRouteError(res, error);
    }
});

// Retrieve the existing org projects repository details (admin only; registered before /repos/:name)
router.get("/repos/projects", authenticateUser, authorizeRoles("admin"), async (req, res) => {
    try {
        const result = await getRepository("projects");
        return res.status(200).json(result);
    } catch (error) {
        return handleRouteError(res, error);
    }
});

// Retrieve repository details by name (ownership verified BEFORE calling GitHub API)
router.get("/repos/:name", authenticateUser, async (req, res) => {
    try {
        const { name } = req.params;

        if (!isValidRepoName(name)) {
            return res.status(400).json({
                success: false,
                code: "INVALID_REPOSITORY_NAME",
                message: "Enter a valid repository name"
            });
        }

        await defaultProjectService.verifyGitHubRepoAccess({
            userId: req.user.id,
            role: req.user.role,
            repoName: name
        });

        const result = await getRepository(name);
        return res.status(200).json(result);
    } catch (error) {
        return handleRouteError(res, error);
    }
});

// Create repository (ownership checked; ordinary users never receive or auto-import untracked existing repos)
router.post("/create-repo", authenticateUser, async (req, res) => {
    let reservedProject = null;
    let reservedCreated = false;
    let repoCreatedOnGitHub = false;

    try {
        const { name, visibility } = req.body || {};

        if (!isValidRepoName(name)) {
            return res.status(400).json({
                success: false,
                code: "INVALID_REPOSITORY_NAME",
                message: "Enter a valid repository name"
            });
        }

        const existingTracked = await defaultProjectService.assertCanUseRepoNameForCreate({
            userId: req.user.id,
            role: req.user.role,
            repoName: name
        });

        // Admins keep direct org repository creation/idempotency without auto-importing untracked repos
        if (req.user.role === "admin") {
            const result = await createRepository(name, { visibility });
            if (existingTracked && String(existingTracked.userId) === String(req.user.id)) {
                await defaultProjectService.persistGitHubRepository({
                    projectId: existingTracked.id,
                    userId: req.user.id,
                    role: req.user.role,
                    repoResult: result,
                    status: existingTracked.status
                });
            }
            const statusCode = result.created ? 201 : 200;
            return res.status(statusCode).json(result);
        }

        // For ordinary users: do not return or claim untracked repositories that already exist in GitHub
        if (!existingTracked) {
            try {
                await getRepository(name);
                return res.status(403).json({
                    success: false,
                    code: "REPOSITORY_ACCESS_DENIED",
                    message: `Repository "${name}" already exists in the organization and is not owned by your account.`
                });
            } catch (lookupError) {
                if (lookupError.status !== 404) {
                    throw lookupError;
                }
            }
        }

        // Reserve or retrieve user's project record before creating the repository
        if (existingTracked) {
            reservedProject = existingTracked;
        } else {
            const reserved = await defaultProjectService.reserveProjectForUploadOrDeploy({
                userId: req.user.id,
                role: req.user.role,
                name,
                visibility: visibility === "public" ? "public" : "private",
                allowExistingRepo: true
            });
            reservedProject = reserved.project;
            reservedCreated = reserved.created;
        }

        const result = await createRepository(name, { visibility });
        repoCreatedOnGitHub = true;

        await defaultProjectService.persistGitHubRepository({
            projectId: reservedProject.id,
            userId: req.user.id,
            role: req.user.role,
            repoResult: result,
            status: result.created ? "repo_created" : reservedProject.status
        });

        const statusCode = result.created ? 201 : 200;
        return res.status(statusCode).json({
            ...result,
            projectId: reservedProject.id
        });
    } catch (error) {
        if (reservedCreated && reservedProject && !repoCreatedOnGitHub) {
            try {
                await defaultProjectService.removeEmptyReservedProject({
                    projectId: reservedProject.id,
                    userId: req.user.id
                });
            } catch {
                // Best-effort cleanup only
            }
        }
        return handleRouteError(res, error);
    }
});

export default router;
