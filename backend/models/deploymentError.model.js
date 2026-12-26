import mongoose from "mongoose";

const deploymentErrorSchema = new mongoose.Schema(
    {
        deploymentId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Deployment",
            required: true
        },
        projectId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Project",
            required: true
        },
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        provider: {
            type: String,
            enum: ["render", "cloudflare"],
            required: true
        },
        errorCode: {
            type: String,
            required: true,
            trim: true,
            maxlength: 100
        },
        category: {
            type: String,
            required: true,
            trim: true,
            maxlength: 80
        },
        stage: {
            type: String,
            default: null,
            trim: true,
            maxlength: 80
        },
        message: {
            type: String,
            required: true,
            trim: true,
            maxlength: 1000
        },
        retryable: {
            type: Boolean,
            default: false
        },
        suggestedAction: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500
        },
        resolved: {
            type: Boolean,
            default: false
        },
        resolvedAt: {
            type: Date,
            default: null
        }
    },
    {
        collection: "deployment_errors",
        timestamps: true
    }
);

deploymentErrorSchema.index({ deploymentId: 1, createdAt: -1 });
deploymentErrorSchema.index({ projectId: 1, resolved: 1 });
deploymentErrorSchema.index({ userId: 1, resolved: 1 });

export const DeploymentError =
    mongoose.models.DeploymentError ||
    mongoose.model("DeploymentError", deploymentErrorSchema);
