import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mongoose from "mongoose";

import { OperationLog } from "../models/operationLog.model.js";
import { Deployment } from "../models/deployment.model.js";
import { DeploymentLog } from "../models/deploymentLog.model.js";
import { DeploymentError } from "../models/deploymentError.model.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env"), quiet: true });

const MODELS = [OperationLog, Deployment, DeploymentLog, DeploymentError];

const run = async () => {
    if (!process.env.MONGODB_URI) {
        throw new Error("MONGODB_URI is missing in backend/.env");
    }

    await mongoose.connect(process.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 10000
    });
    console.log(`[db:init] Connected to database: ${mongoose.connection.name}`);

    const existing = new Set(
        (await mongoose.connection.db.listCollections().toArray()).map((c) => c.name)
    );

    for (const Model of MODELS) {
        const name = Model.collection.collectionName;
        if (!existing.has(name)) {
            await Model.createCollection();
            console.log(`[db:init] Created collection: ${name}`);
        } else {
            console.log(`[db:init] Collection already exists: ${name}`);
        }
        await Model.createIndexes();
        console.log(`[db:init] Verified indexes for: ${name}`);
    }

    await mongoose.disconnect();
    console.log("[db:init] Done.");
};

run().catch((err) => {
    console.error("[db:init] Failed:", err.message);
    process.exit(1);
});
