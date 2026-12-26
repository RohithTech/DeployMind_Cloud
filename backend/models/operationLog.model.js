import mongoose from "mongoose";

export const OPERATION_TYPES = Object.freeze([
    "analysis",
    "repository_creation",
    "recovery"
]);

export const OPERATION_LOG_LEVELS = Object.freeze([
    "info",
    "warn",
    "error"
]);

const operationLogSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        uploadId: {
            type: String,
            default: null,
            trim: true,
            maxlength: 80
        },
        projectId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Project",
            default: null
        },
        operationId: {
            type: String,
            default: null,
            trim: true,
            maxlength: 80
        },
        operationType: {
            type: String,
            enum: OPERATION_TYPES,
            required: true
        },
        stage: {
            type: String,
            required: true,
            trim: true,
            maxlength: 80
        },
        level: {
            type: String,
            enum: OPERATION_LOG_LEVELS,
            default: "info"
        },
        message: {
            type: String,
            required: true,
            trim: true,
            maxlength: 500
        },
        errorCode: {
            type: String,
            default: null,
            trim: true,
            maxlength: 80
        },
        durationMs: {
            type: Number,
            default: null,
            min: 0
        },
        metadata: {
            type: mongoose.Schema.Types.Mixed,
            default: null
        },
        expiresAt: {
            type: Date,
            default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
        }
    },
    {
        collection: "operation_logs",
        timestamps: { createdAt: true, updatedAt: false }
    }
);

operationLogSchema.index({ userId: 1, createdAt: -1 });
operationLogSchema.index({ uploadId: 1, createdAt: 1 });
operationLogSchema.index({ projectId: 1, createdAt: -1 });
operationLogSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const OperationLog =
    mongoose.models.OperationLog ||
    mongoose.model("OperationLog", operationLogSchema);
