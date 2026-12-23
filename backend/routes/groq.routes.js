import express from "express";

import { authenticateUser } from "../middleware/auth.middleware.js";
import { authorizeRoles } from "../middleware/role.middleware.js";
import { handleZipUpload } from "../middleware/upload.middleware.js";
import { testGroq, analyzeProject } from "../controllers/groq.controller.js";

const router = express.Router();

// Test Groq API connectivity and configured free-tier model (admin only)
router.get("/test", authenticateUser, authorizeRoles("admin"), testGroq);

// Upload project ZIP, extract safely, and analyze project metadata/files directly via Groq (authenticated)
router.post("/analyze", authenticateUser, handleZipUpload, analyzeProject);

export default router;
