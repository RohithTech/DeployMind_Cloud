import { parseBoundedPositiveInt } from "../../utils/analysis.utils.js";

export const getConfidenceThresholds = (overrides = {}) => {
    const highThreshold = overrides.highThreshold
        ?? parseBoundedPositiveInt(process.env.RULE_CONFIDENCE_HIGH_THRESHOLD, 90, 100);
    const mediumThreshold = overrides.mediumThreshold
        ?? parseBoundedPositiveInt(process.env.RULE_CONFIDENCE_MEDIUM_THRESHOLD, 75, highThreshold);

    return {
        highThreshold,
        mediumThreshold
    };
};

export const calculateConfidenceAssessment = ({
    matches = [],
    packageManagerResult = null,
    validationResult = null,
    thresholds = getConfidenceThresholds()
}) => {
    if (!Array.isArray(matches) || matches.length === 0) {
        return {
            confidenceScore: 0,
            selectedMatch: null,
            competingMatches: [],
            hasConflict: false,
            action: "ai_fallback",
            reason: "UNKNOWN_FRAMEWORK"
        };
    }

    const primary = matches[0];
    let score = primary.score;
    const competingMatches = matches.slice(1).filter((m) => m.score >= 60);
    let hasConflict = false;
    const adjustments = [];

    // Check if competing frameworks (excluding parent/child priority overrides) are close in score
    const conflicting = competingMatches.filter(
        (m) => m.category === primary.category && Math.abs(primary.priority - m.priority) <= 5
    );

    if (conflicting.length > 0) {
        hasConflict = true;
        score -= 25;
        adjustments.push(`Conflicting framework signals detected (${conflicting.map((c) => c.framework).join(", ")})`);
    }

    if (packageManagerResult?.conflict) {
        hasConflict = true;
        score -= 25;
        adjustments.push(packageManagerResult.conflictReason || "Package manager conflict detected.");
    }

    if (validationResult && !validationResult.valid) {
        score -= 20;
        adjustments.push(`Configuration validation errors: ${validationResult.errors.join("; ")}`);
    }

    const boundedScore = Math.max(0, Math.min(100, Math.round(score)));

    let action;
    let reason = null;

    if (hasConflict) {
        action = "conflict_review";
        reason = "CONFLICTING_SIGNALS";
    } else if (boundedScore >= thresholds.highThreshold && (!validationResult || validationResult.valid)) {
        action = "use_rule_based";
    } else if (boundedScore >= thresholds.mediumThreshold) {
        action = "inspect_further";
        reason = "MODERATE_CONFIDENCE";
    } else {
        action = "ai_fallback";
        reason = "LOW_CONFIDENCE";
    }

    return {
        confidenceScore: boundedScore,
        selectedMatch: primary,
        competingMatches,
        hasConflict,
        adjustments,
        action,
        reason,
        thresholds
    };
};
