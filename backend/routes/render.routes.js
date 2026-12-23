import express from "express";

import { authenticateUser } from "../middleware/auth.middleware.js";
import { requireRenderServiceOwnership } from "../middleware/ownership.middleware.js";
import { handleZipUpload } from "../middleware/upload.middleware.js";
import {
    deployRender,
    getRenderServiceDetails,
    retryRenderDeployment,
    redeployRenderProject,
    getRenderDeploymentStatus,
    getRenderDeploymentLogs
} from "../controllers/render.controller.js";

const router = express.Router();

// Manually trigger Render deployment for an existing GitHub-backed project (JSON: { projectId })
router.post("/deploy", authenticateUser, deployRender);

// Render service details & live website URL
router.get("/:serviceId/details", authenticateUser, requireRenderServiceOwnership, getRenderServiceDetails);

// Retry failed deployment on an existing Render service
router.post("/:serviceId/retry", authenticateUser, requireRenderServiceOwnership, retryRenderDeployment);

// Upload updated ZIP and redeploy existing Render service (ownership verified before accepting file upload)
router.post(
    "/:serviceId/redeploy",
    authenticateUser,
    requireRenderServiceOwnership,
    handleZipUpload,
    redeployRenderProject
);

// Deployment status & incremental logs
router.get("/:serviceId/:deployId/status", authenticateUser, requireRenderServiceOwnership, getRenderDeploymentStatus);
router.get("/:serviceId/:deployId/logs", authenticateUser, requireRenderServiceOwnership, getRenderDeploymentLogs);

export default router;
