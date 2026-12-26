import express from "express";

import { authenticateUser } from "../middleware/auth.middleware.js";
import {
    submitAsyncDeployment,
    listUserDeployments,
    getDeploymentById,
    getDeploymentLogsEndpoint,
    getDeploymentErrorsEndpoint
} from "../controllers/deployment.controller.js";

const router = express.Router();

router.post("/", authenticateUser, submitAsyncDeployment);
router.get("/", authenticateUser, listUserDeployments);
router.get("/:deploymentId", authenticateUser, getDeploymentById);
router.get("/:deploymentId/logs", authenticateUser, getDeploymentLogsEndpoint);
router.get("/:deploymentId/errors", authenticateUser, getDeploymentErrorsEndpoint);

export default router;
