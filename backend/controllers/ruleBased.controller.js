import { analyzeProjectRuleFirst } from "../services/ruleBasedAnalysis.service.js";
import { analyzeDeploymentError } from "../services/rule-based/errorAnalyzer.service.js";
import { createProjectAnalyzeHandler } from "../utils/analysisController.utils.js";

/**
 * POST /api/rulebased/analyze
 * Rule-Based Project Analysis: Rule-Based Engine first, with automatic Gemini -> Groq AI fallback only when needed.
 */
export const analyzeProjectRuleBased = createProjectAnalyzeHandler({
    analyzeFiles: analyzeProjectRuleFirst,
    defaultErrorCode: "RULE_BASED_PROJECT_ANALYSIS_FAILED",
    defaultErrorMessage: "Failed to analyze uploaded project.",
    includeProviderMetadata: true,
    ruleBasedMode: true
});

/**
 * POST /api/rulebased/analyze-error
 * Rule-based deployment error diagnosis with AI fallback when no deterministic rule matches.
 */
export const analyzeErrorLogRuleBased = async (req, res) => {
    const startTime = Date.now();
    try {
        const { error, logs, message, allowAiFallback = true } = req.body || {};
        const input = error || logs || message || "";

        if (!input || (typeof input === "string" && !input.trim())) {
            return res.status(400).json({
                success: false,
                code: "MISSING_ERROR_INPUT",
                message: "Provide 'error', 'logs', or 'message' in the request body.",
                durationMs: Date.now() - startTime
            });
        }

        const result = await analyzeDeploymentError(input, {
            allowAiFallback: Boolean(allowAiFallback)
        });

        return res.status(200).json({
            ...result,
            durationMs: Date.now() - startTime
        });
    } catch (err) {
        return res.status(err.status || 500).json({
            success: false,
            code: err.code || "ERROR_ANALYSIS_FAILED",
            message: err.message || "Failed to analyze deployment error.",
            durationMs: Date.now() - startTime
        });
    }
};
