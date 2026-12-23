import mongoose from "mongoose";

const sanitizeSerializedOtp = (_doc, ret) => {
    delete ret.otpHash;
    delete ret.__v;
    return ret;
};

const passwordResetOtpSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: [true, "userId is required."]
        },
        challengeId: {
            type: String,
            required: [true, "challengeId is required."],
            trim: true
        },
        otpHash: {
            type: String,
            required: [true, "otpHash is required."],
            select: false
        },
        attempts: {
            type: Number,
            required: [true, "attempts is required."],
            default: 0,
            min: [0, "attempts cannot be negative."],
            validate: {
                validator: (value) => Number.isInteger(value) && value >= 0,
                message: "attempts must be a non-negative integer."
            }
        },
        expiresAt: {
            type: Date,
            required: [true, "expiresAt is required."]
        }
    },
    {
        collection: "password_reset_otps",
        timestamps: true,
        toJSON: { transform: sanitizeSerializedOtp },
        toObject: { transform: sanitizeSerializedOtp }
    }
);

// Enforce at most one active OTP challenge per user
passwordResetOtpSchema.index({ userId: 1 }, { unique: true });

// Automatically clean up expired OTP documents in MongoDB (asynchronous background sweep)
passwordResetOtpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const PasswordResetOtp =
    mongoose.models.PasswordResetOtp ||
    mongoose.model("PasswordResetOtp", passwordResetOtpSchema);
