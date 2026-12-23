import express from "express";

import { authenticateUser } from "../middleware/auth.middleware.js";
import { requireCloudflareProjectOwnership } from "../middleware/ownership.middleware.js";
import { handleZipUpload } from "../middleware/upload.middleware.js";
import {
    deployCloudflare,
    getCloudflareProjectDetails,
    getCloudflareDeploymentStatus,
    getCloudflareDeploymentLogs,
    retryCloudflareDeployment,
    redeployCloudflareProject
} from "../controllers/cloudflare.controller.js";

const router = express.Router();

// Manually trigger Cloudflare Pages deployment for an existing GitHub-backed project (JSON: { projectId })
router.post("/deploy", authenticateUser, deployCloudflare);

// Cloudflare Pages project details & live production URL
router.get("/:projectName/details", authenticateUser, requireCloudflareProjectOwnership, getCloudflareProjectDetails);

// Retry failed deployment on an existing Cloudflare Pages project
router.post("/:projectName/retry", authenticateUser, requireCloudflareProjectOwnership, retryCloudflareDeployment);

// Upload updated ZIP and redeploy existing Cloudflare Pages project (ownership verified before accepting file upload)
router.post(
    "/:projectName/redeploy",
    authenticateUser,
    requireCloudflareProjectOwnership,
    handleZipUpload,
    redeployCloudflareProject
);

// Deployment status & build logs
router.get("/:projectName/:deployId/status", authenticateUser, requireCloudflareProjectOwnership, getCloudflareDeploymentStatus);
router.get("/:projectName/:deployId/logs", authenticateUser, requireCloudflareProjectOwnership, getCloudflareDeploymentLogs);

export default router;
