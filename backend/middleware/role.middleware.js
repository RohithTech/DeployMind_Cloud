import { USER_ROLES } from "../models/user.model.js";

export const authorizeRoles = (...allowedRoles) => {
    const normalizedAllowed = allowedRoles.filter((role) => USER_ROLES.includes(role));

    return (req, res, next) => {
        if (!req.user || !req.user.role) {
            return res.status(401).json({
                success: false,
                code: "AUTHENTICATION_REQUIRED",
                message: "Authentication is required to access this resource."
            });
        }

        if (!normalizedAllowed.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                code: "FORBIDDEN",
                message: "Insufficient permissions to access this resource."
            });
        }

        return next();
    };
};
