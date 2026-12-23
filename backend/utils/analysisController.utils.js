import { ValidationError } from "./fileValidator.js";
import { cleanupPaths } from "./cleanup.js";
import { extractAndValidateZip } from "../services/zip.service.js";

export const buildErrorPayload = (error, defaultCode, defaultMessage, durationMs, extra = {}) => {
    const payload = {
        success: false,
        code: error.code || defaultCode,
        message: error.message || defaultMessage,
        durationMs,
        ...extra
    };

    if (error.details !== undefined) {
        payload.details = error.details;
    }

    return payload;
};

const extractAnalysisRequestOptions = (req) => {
    const body = req.body || {};
    const preferredProvider = typeof body.provider === "string" && body.provider.trim()
        ? body.provider.trim()
        : typeof body.preferredProvider === "string" && body.preferredProvider.trim()
            ? body.preferredProvider.trim()
            : null;

    const overrides = {};
    if (typeof body.buildCommand === "string" && body.buildCommand.trim()) {
        overrides.buildCommand = body.buildCommand.trim();
    }
    if (typeof body.outputDir === "string" && body.outputDir.trim()) {
        overrides.outputDir = body.outputDir.trim();
    }
    if (typeof body.rootDir === "string" && body.rootDir.trim()) {
        overrides.rootDir = body.rootDir.trim();
    }

    return { preferredProvider, overrides };
};

export const createProjectAnalyzeHandler = ({
    analyzeFiles,
    defaultErrorCode = "PROJECT_ANALYSIS_FAILED",
    defaultErrorMessage = "Failed to analyze uploaded project.",
    includeProviderMetadata = false,
    ruleBasedMode = false,
    hybridMode = false
}) => async (req, res) => {
    const startTime = Date.now();
    const uploadDir = req.uploadContext ? req.uploadContext.uploadDir : null;
    const extractDir = req.uploadContext ? req.uploadContext.extractDir : null;
    const useRuleBasedMode = Boolean(ruleBasedMode || hybridMode);

    let extractionCompleted = false;
    let responseStatus = 500;
    let responseBody = null;

    try {
        if (!req.file) {
            throw new ValidationError(
                "Missing ZIP file. Upload a .zip archive under form field 'file'.",
                400,
                "MISSING_ZIP_FILE"
            );
        }

        const extraction = await extractAndValidateZip(req.file.path, extractDir);
        extractionCompleted = true;

        const analysisResult = useRuleBasedMode
            ? await analyzeFiles(extraction.files, extractAnalysisRequestOptions(req))
            : await analyzeFiles(extraction.files);

        const stats = {
            ...extraction.stats,
            inspectedFileCount: Array.isArray(analysisResult.inspectedFiles)
                ? analysisResult.inspectedFiles.length
                : 0,
            filteredFileCount: Array.isArray(analysisResult.projectStructure)
                ? analysisResult.projectStructure.length
                : 0
        };

        if (useRuleBasedMode && analysisResult.success === false) {
            const { statusCode, ...rest } = analysisResult;
            responseStatus = statusCode || 503;
            responseBody = {
                ...rest,
                uploadedZipFilename: req.file.originalname,
                extractionStatus: "extracted",
                stats,
                durationMs: Date.now() - startTime
            };
        } else {
            responseStatus = 200;
            const { statusCode: _ignoredStatus, ...ruleBasedFields } = useRuleBasedMode ? analysisResult : {};
            responseBody = {
                success: true,
                ...(includeProviderMetadata
                    ? {
                        provider: analysisResult.provider ?? null,
                        fallbackTriggered: Boolean(analysisResult.fallbackTriggered),
                        fallbackReason: analysisResult.fallbackReason ?? null
                    }
                    : {}),
                ...(useRuleBasedMode ? ruleBasedFields : {}),
                uploadedZipFilename: req.file.originalname,
                extractionStatus: "extracted",
                stats,
                model: analysisResult.model ?? null,
                modelVersion: analysisResult.modelVersion ?? null,
                projectStructure: analysisResult.projectStructure,
                inspectedFiles: analysisResult.inspectedFiles,
                excludedRulesApplied: analysisResult.excludedRulesApplied,
                analysis: analysisResult.analysis,
                usage: analysisResult.usage ?? null,
                durationMs: Date.now() - startTime
            };
        }
    } catch (error) {
        responseStatus = error.status || 500;
        responseBody = buildErrorPayload(
            error,
            defaultErrorCode,
            defaultErrorMessage,
            Date.now() - startTime,
            {
                uploadedZipFilename: req.file ? req.file.originalname : null,
                extractionStatus: extractionCompleted ? "extracted" : "failed"
            }
        );
    } finally {
        await cleanupPaths(uploadDir, extractDir);
    }

    return res.status(responseStatus).json(responseBody);
};
