import express from "express";

import { authenticateUser } from "../middleware/auth.middleware.js";
import { handleZipUpload } from "../middleware/upload.middleware.js";

import {
    analyzeProjectRuleBased,
    analyzeErrorLogRuleBased
} from "../controllers/ruleBased.controller.js";

const router = express.Router();

router.post("/analyze", authenticateUser, handleZipUpload, analyzeProjectRuleBased);
router.post("/analyze-error", authenticateUser, analyzeErrorLogRuleBased);

export default router;
