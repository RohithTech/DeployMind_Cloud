import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import multer from "multer";

import {
    UPLOADS_DIR,
    EXTRACTED_DIR,
    cleanupPaths
} from "../utils/cleanup.js";
import {
    MAX_UPLOAD_SIZE_BYTES,
    ValidationError,
    isAllowedZipUpload
} from "../utils/fileValidator.js";
import { UPLOAD_LIMITS } from "../utils/uploadConfig.js";

const initUploadContext = (req) => {
    if (!req.uploadContext) {
        const uploadId = crypto.randomUUID();
        req.uploadContext = {
            uploadId,
            uploadDir: path.join(UPLOADS_DIR, uploadId),
            extractDir: path.join(EXTRACTED_DIR, uploadId)
        };
    }
    return req.uploadContext;
};

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        try {
            const ctx = initUploadContext(req);
            fs.mkdirSync(ctx.uploadDir, { recursive: true });
            cb(null, ctx.uploadDir);
        } catch (err) {
            cb(err);
        }
    },
    filename: (req, file, cb) => {
        const safeBase = path.basename(file.originalname || "upload.zip")
            .replace(/[^a-zA-Z0-9._-]/g, "_");
        cb(null, `${Date.now()}-${safeBase}`);
    }
});

const upload = multer({
    storage,
    limits: {
        fileSize: MAX_UPLOAD_SIZE_BYTES,
        files: 1
    },
    fileFilter: (req, file, cb) => {
        if (!isAllowedZipUpload(file)) {
            return cb(
                new ValidationError(
                    "Unsupported file type. Only .zip archives are allowed.",
                    400,
                    "UNSUPPORTED_FILE_TYPE"
                )
            );
        }
        return cb(null, true);
    }
});

export const handleZipUpload = (req, res, next) => {
    initUploadContext(req);

    upload.single("file")(req, res, async (err) => {
        if (!err) {
            return next();
        }

        // Clean up any partial upload directory on Multer rejection
        if (req.uploadContext) {
            await cleanupPaths(req.uploadContext.uploadDir, req.uploadContext.extractDir);
        }

        if (err instanceof multer.MulterError) {
            if (err.code === "LIMIT_FILE_SIZE") {
                return res.status(413).json({
                    success: false,
                    code: "FILE_TOO_LARGE",
                    message: `Uploaded ZIP file exceeds the ${UPLOAD_LIMITS.maxUploadSizeLabel} size limit.`
                });
            }

            if (err.code === "LIMIT_UNEXPECTED_FILE") {
                const receivedField = err.field || null;
                console.warn(
                    `[Upload] Multer ${err.code} on ${req.originalUrl}: received field=${JSON.stringify(receivedField)}`
                );
                return res.status(400).json({
                    success: false,
                    code: "UNEXPECTED_FILE_FIELD",
                    message: receivedField
                        ? `Unexpected file field '${receivedField}'. Upload a single ZIP archive under field 'file'.`
                        : "Unexpected file field. Upload a single ZIP archive under field 'file'.",
                    details: {
                        multerCode: err.code,
                        expectedField: "file",
                        receivedField
                    }
                });
            }

            return res.status(400).json({
                success: false,
                code: err.code || "UPLOAD_ERROR",
                message: err.message
            });
        }

        const status = err.status || 400;
        return res.status(status).json({
            success: false,
            code: err.code || "UPLOAD_ERROR",
            message: err.message || "File upload failed."
        });
    });
};
