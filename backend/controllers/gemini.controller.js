import {
    testGeminiConnection,
    analyzeProjectWithGemini
} from "../services/gemini.service.js";
import {
    buildErrorPayload,
    createProjectAnalyzeHandler
} from "../utils/analysisController.utils.js";

/**
 * GET /api/gemini/test
 * Verify Gemini API key, model availability, and live response.
 */
export const testGemini = async (req, res) => {
    const startTime = Date.now();

    try {
        const result = await testGeminiConnection();

        return res.status(200).json({
            success: true,
            ...result,
            durationMs: Date.now() - startTime
        });
    } catch (error) {
        return res.status(error.status || 500).json(
            buildErrorPayload(
                error,
                "GEMINI_CONNECTION_FAILED",
                "Failed to connect to the Gemini API.",
                Date.now() - startTime,
                {
                    connected: false,
                    status: "disconnected"
                }
            )
        );
    }
};

/**
 * POST /api/gemini/analyze
 * Accept a project ZIP archive, extract & filter safe files, and analyze via Gemini.
 */
export const analyzeProject = createProjectAnalyzeHandler({
    analyzeFiles: analyzeProjectWithGemini,
    defaultErrorCode: "PROJECT_ANALYSIS_FAILED",
    defaultErrorMessage: "Failed to analyze uploaded project with Gemini."
});
