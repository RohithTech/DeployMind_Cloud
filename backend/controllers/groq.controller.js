import {
    testGroqConnection,
    analyzeProjectWithGroq
} from "../services/groq.service.js";
import {
    buildErrorPayload,
    createProjectAnalyzeHandler
} from "../utils/analysisController.utils.js";

/**
 * GET /api/groq/test
 * Verify Groq API key, model availability, and live response.
 */
export const testGroq = async (req, res) => {
    const startTime = Date.now();

    try {
        const result = await testGroqConnection();

        return res.status(200).json({
            success: true,
            ...result,
            durationMs: Date.now() - startTime
        });
    } catch (error) {
        return res.status(error.status || 500).json(
            buildErrorPayload(
                error,
                "GROQ_CONNECTION_FAILED",
                "Failed to connect to the Groq API.",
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
 * POST /api/groq/analyze
 * Accept a project ZIP archive, extract & filter safe files, and analyze directly via Groq.
 */
export const analyzeProject = createProjectAnalyzeHandler({
    analyzeFiles: analyzeProjectWithGroq,
    defaultErrorCode: "PROJECT_ANALYSIS_FAILED",
    defaultErrorMessage: "Failed to analyze uploaded project with Groq."
});
