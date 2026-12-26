import mongoose from "mongoose";

export const USER_ROLES = Object.freeze(["client", "admin"]);
export const USER_STATUSES = Object.freeze(["active", "suspended", "deleted"]);
export const AUTH_PROVIDERS = Object.freeze(["local", "google"]);

const EMAIL_FORMAT_REGEX = /^[^\s@<>()[\]\\,;:\"]+@[^\s@<>()[\]\\,;:\"]+\.[^\s@<>()[\]\\,;:\"]{2,}$/;

const sanitizeSerializedUser = (_doc, ret) => {
    delete ret.passwordHash;
    delete ret.googleId;
    delete ret.__v;
    return ret;
};

const userSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: [true, "Name is required."],
            trim: true,
            minlength: [2, "Name must be at least 2 characters long."],
            maxlength: [80, "Name must not exceed 80 characters."]
        },
        email: {
            type: String,
            required: [true, "Email is required."],
            trim: true,
            lowercase: true,
            maxlength: [254, "Email must not exceed 254 characters."],
            validate: {
                validator: (value) => typeof value === "string" && EMAIL_FORMAT_REGEX.test(value),
                message: "Please provide a valid email address."
            }
        },
        passwordHash: {
            type: String,
            required: function isPasswordRequired() {
                const providers = Array.isArray(this.authProviders) && this.authProviders.length > 0
                    ? this.authProviders
                    : ["local"];
                return providers.includes("local");
            },
            default: undefined,
            select: false
        },
        googleId: {
            type: String,
            trim: true,
            default: undefined,
            select: false
        },
        authProviders: {
            type: [String],
            enum: {
                values: AUTH_PROVIDERS,
                message: "Authentication provider must be 'local' or 'google'."
            },
            default: () => ["local"]
        },
        avatar: {
            type: String,
            trim: true,
            default: null,
            maxlength: 2048
        },
        isEmailVerified: {
            type: Boolean,
            default: false
        },
        role: {
            type: String,
            enum: {
                values: USER_ROLES,
                message: "Role must be either 'client' or 'admin'."
            },
            default: "client"
        },
        status: {
            type: String,
            enum: {
                values: USER_STATUSES,
                message: "Status must be 'active', 'suspended', or 'deleted'."
            },
            default: "active"
        },
        lastLoginAt: {
            type: Date,
            default: null
        },
        passwordChangedAt: {
            type: Date,
            default: null
        },
        tokenVersion: {
            type: Number,
            default: 0,
            min: [0, "Token version cannot be negative."],
            validate: {
                validator: (value) => Number.isInteger(value) && value >= 0,
                message: "Token version must be a non-negative integer."
            }
        }
    },
    {
        collection: "users",
        timestamps: true,
        toJSON: { transform: sanitizeSerializedUser },
        toObject: { transform: sanitizeSerializedUser }
    }
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index(
    { googleId: 1 },
    {
        unique: true,
        partialFilterExpression: { googleId: { $type: "string" } }
    }
);
userSchema.index({ role: 1, status: 1 });

export const User = mongoose.models.User || mongoose.model("User", userSchema);
