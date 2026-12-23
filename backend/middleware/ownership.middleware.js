import * as defaultProjectService from "../services/project.service.js";
import { isValidCloudflareProjectName } from "../services/cloudflare.service.js";
import { ValidationError } from "../utils/fileValidator.js";

const isValidRenderServiceId = (serviceId) =>
    typeof serviceId === "string" && /^srv-[a-zA-Z0-9_-]{4,64}$/.test(serviceId);

const sendOwnershipError = (res, error, extra = {}) => {
    const status = error && typeof error.status === "number" ? error.status : 500;
    const payload = {
        success: false,
        ...extra,
        code: (error && error.code) || "ACCESS_DENIED",
        message: (error && error.message) || "Access denied."
    };

    if (error && error.details !== undefined) {
        payload.details = error.details;
    }

    return res.status(status).json(payload);
};

export const createOwnershipMiddleware = (projectService = defaultProjectService) => {
    const requireProjectOwnership = async (req, res, next) => {
        try {
            if (!req.user || !req.user.id) {
                return sendOwnershipError(
                    res,
                    new ValidationError("Authentication required.", 401, "AUTHENTICATION_REQUIRED")
                );
            }

            const project = await projectService.getProjectByIdForUser({
                projectId: req.params.id,
                userId: req.user.id,
                role: req.user.role
            });

            req.project = project;
            return next();
        } catch (error) {
            return sendOwnershipError(res, error);
        }
    };

    const requireRenderServiceOwnership = async (req, res, next) => {
        try {
            if (!req.user || !req.user.id) {
                return sendOwnershipError(
                    res,
                    new ValidationError("Authentication required.", 401, "AUTHENTICATION_REQUIRED")
                );
            }

            const { serviceId } = req.params;
            if (!isValidRenderServiceId(serviceId)) {
                return sendOwnershipError(
                    res,
                    new ValidationError(
                        "Invalid Render serviceId format.",
                        400,
                        "INVALID_SERVICE_IDENTIFIER"
                    )
                );
            }

            const project = await projectService.verifyRenderServiceAccess({
                userId: req.user.id,
                role: req.user.role,
                serviceId
            });

            req.project = project;
            return next();
        } catch (error) {
            return sendOwnershipError(res, error);
        }
    };

    const requireCloudflareProjectOwnership = async (req, res, next) => {
        try {
            if (!req.user || !req.user.id) {
                return sendOwnershipError(
                    res,
                    new ValidationError("Authentication required.", 401, "AUTHENTICATION_REQUIRED")
                );
            }

            const { projectName } = req.params;
            if (!isValidCloudflareProjectName(projectName)) {
                return sendOwnershipError(
                    res,
                    new ValidationError(
                        "Invalid Cloudflare Pages project name format.",
                        400,
                        "INVALID_CLOUDFLARE_PROJECT_NAME"
                    ),
                    { provider: "cloudflare" }
                );
            }

            const project = await projectService.verifyCloudflareProjectAccess({
                userId: req.user.id,
                role: req.user.role,
                projectName
            });

            req.project = project;
            return next();
        } catch (error) {
            return sendOwnershipError(res, error, { provider: "cloudflare" });
        }
    };

    return {
        requireProjectOwnership,
        requireRenderServiceOwnership,
        requireCloudflareProjectOwnership
    };
};

const defaultOwnershipMiddleware = createOwnershipMiddleware();

export const {
    requireProjectOwnership,
    requireRenderServiceOwnership,
    requireCloudflareProjectOwnership
} = defaultOwnershipMiddleware;
