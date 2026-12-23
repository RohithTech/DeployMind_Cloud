import express from "express";

import { authenticateUser } from "../middleware/auth.middleware.js";
import { authorizeRoles } from "../middleware/role.middleware.js";
import { handleZipUpload } from "../middleware/upload.middleware.js";
import { testGemini, analyzeProject } from "../controllers/gemini.controller.js";

const router = express.Router();

// Test Gemini API connectivity and configured free-tier model (admin only)
router.get("/test", authenticateUser, authorizeRoles("admin"), testGemini);

// Upload project ZIP, extract safely, and analyze project metadata/files via Gemini (authenticated)
router.post("/analyze", authenticateUser, handleZipUpload, analyzeProject);

export default router;
