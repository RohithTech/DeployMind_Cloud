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
    deleteProject
} from "../controllers/project.controller.js";

const router = express.Router();

// Static routes MUST be registered before parameterized /:id routes.
// Upload project ZIP, extract safely, and analyze via Rule-Based Engine with AI fallback (authenticated)
router.post("/analyze", authenticateUser, handleZipUpload, analyzeUploadedProject);

// Upload project ZIP, extract safely, persist Project record, create GitHub repo, and push source files
router.post("/upload", authenticateUser, handleZipUpload, uploadProject);

// Authenticated Project Management CRUD routes
router.post("/", authenticateUser, createProject);
router.get("/", authenticateUser, listProjects);
router.get("/:id", authenticateUser, requireProjectOwnership, getProjectById);
router.patch("/:id/archive", authenticateUser, requireProjectOwnership, archiveProject);
router.patch("/:id/restore", authenticateUser, requireProjectOwnership, restoreProject);
router.patch("/:id/pin", authenticateUser, requireProjectOwnership, pinProject);
router.patch("/:id/unpin", authenticateUser, requireProjectOwnership, unpinProject);
router.patch("/:id", authenticateUser, requireProjectOwnership, updateProject);
router.delete("/:id", authenticateUser, requireProjectOwnership, deleteProject);

export default router;
