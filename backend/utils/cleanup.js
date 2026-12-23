import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const TEMP_ROOT = path.resolve(__dirname, "..", "temp");
export const UPLOADS_DIR = path.join(TEMP_ROOT, "uploads");
export const EXTRACTED_DIR = path.join(TEMP_ROOT, "extracted");

export const ensureTempDirectories = async () => {
    await mkdir(UPLOADS_DIR, { recursive: true });
    await mkdir(EXTRACTED_DIR, { recursive: true });
};

export const cleanupPaths = async (...targets) => {
    const uniqueTargets = [...new Set(targets.filter(Boolean))];

    await Promise.all(
        uniqueTargets.map(async (targetPath) => {
            try {
                await rm(targetPath, {
                    recursive: true,
                    force: true,
                    maxRetries: 3,
                    retryDelay: 100
                });
            } catch (err) {
                console.warn(`Temp cleanup warning for ${path.basename(targetPath)}: ${err.message}`);
            }
        })
    );
};
