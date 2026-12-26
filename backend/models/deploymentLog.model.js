import mongoose from "mongoose";

const deploymentLogSchema = new mongoose.Schema(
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
        sequence: {
            type: Number,
            required: true,
            min: 0
        },
        level: {
            type: String,
            enum: ["info", "warn", "error"],
            default: "info"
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
            maxlength: 2000
        },
        timestamp: {
            type: Date,
            default: Date.now
        }
    },
    {
        collection: "deployment_logs",
        timestamps: { createdAt: true, updatedAt: false }
    }
);

deploymentLogSchema.index({ deploymentId: 1, sequence: 1 }, { unique: true });
deploymentLogSchema.index({ projectId: 1, createdAt: -1 });
deploymentLogSchema.index({ userId: 1, createdAt: -1 });

export const DeploymentLog =
    mongoose.models.DeploymentLog ||
    mongoose.model("DeploymentLog", deploymentLogSchema);
