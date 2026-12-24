import express from "express";

import { authenticateUser } from "../middleware/auth.middleware.js";
import { requireProjectOwnership } from "../middleware/ownership.middleware.js";
import { handleZipUpload } from "../middleware/upload.middleware.js";
import {
    uploadProject,
    analyzeUploadedProject,
    createProject,
    listProjects,
    getProjectById,
    updateProject,
    archiveProject,
    restoreProject,
    pinProject,
    unpinProject,
    deleteProject,
    listProjectVersions,
    getProjectVersion,
    getUploadConfig,
    uploadProjectVersion,
    reconcileProjectVersion,
    restoreProjectVersion,
    publishUpdatedProject,
    updateDeploymentSettings
} from "../controllers/project.controller.js";

const router = express.Router();

// Static routes MUST be registered before parameterized /:id routes.
// Upload project ZIP, extract safely, and analyze via Rule-Based Engine with AI fallback (authenticated)
router.get("/upload-config", authenticateUser, getUploadConfig);
router.post("/analyze", authenticateUser, handleZipUpload, analyzeUploadedProject);

// Upload project ZIP, extract safely, persist Project record, create GitHub repo, and push source files
router.post("/upload", authenticateUser, handleZipUpload, uploadProject);

// Authenticated Project Management CRUD routes
router.post("/", authenticateUser, createProject);
router.get("/", authenticateUser, listProjects);
router.post("/:id/versions/reconcile", authenticateUser, requireProjectOwnership, reconcileProjectVersion);
router.get("/:id/versions", authenticateUser, requireProjectOwnership, listProjectVersions);
router.get("/:id/versions/:versionNumber", authenticateUser, requireProjectOwnership, getProjectVersion);
router.post("/:id/versions/:versionNumber/restore", authenticateUser, requireProjectOwnership, restoreProjectVersion);
router.post("/:id/versions", authenticateUser, requireProjectOwnership, handleZipUpload, uploadProjectVersion);
router.post("/:id/publish-update", authenticateUser, requireProjectOwnership, publishUpdatedProject);
router.patch("/:id/deployment-settings", authenticateUser, requireProjectOwnership, updateDeploymentSettings);
router.get("/:id", authenticateUser, requireProjectOwnership, getProjectById);
router.patch("/:id/archive", authenticateUser, requireProjectOwnership, archiveProject);
router.patch("/:id/restore", authenticateUser, requireProjectOwnership, restoreProject);
router.patch("/:id/pin", authenticateUser, requireProjectOwnership, pinProject);
router.patch("/:id/unpin", authenticateUser, requireProjectOwnership, unpinProject);
router.patch("/:id", authenticateUser, requireProjectOwnership, updateProject);
router.delete("/:id", authenticateUser, requireProjectOwnership, deleteProject);

export default router;
