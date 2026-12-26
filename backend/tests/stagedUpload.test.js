import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { UPLOADS_DIR, EXTRACTED_DIR, cleanupPaths } from "../utils/cleanup.js";
import { loadStagedUploadFiles } from "../services/stagedUpload.service.js";

const testHash = (buffer) =>
    crypto.createHash("sha256").update(buffer).digest("hex");

test("staged upload integrity: valid ZIP and extracted files load without re-extraction", async () => {
    const key = `test-${crypto.randomUUID()}`;
    const uploadDir = path.join(UPLOADS_DIR, key);
    const extractDir = path.join(EXTRACTED_DIR, key);
    await fs.promises.mkdir(uploadDir, { recursive: true });
    await fs.promises.mkdir(path.join(extractDir, "app"), { recursive: true });

    const zipBytes = Buffer.from("mock-zip-content");
    const sourceBytes = Buffer.from("export default 1;\n");
    const zipFilename = "staged.zip";
    await fs.promises.writeFile(path.join(uploadDir, zipFilename), zipBytes);
    await fs.promises.writeFile(path.join(extractDir, "app", "index.js"), sourceBytes);

    const manifestHash = crypto.createHash("sha256");
    manifestHash.update(`index.js\0${sourceBytes.length}\0`);
    manifestHash.update(sourceBytes);

    const staged = {
        internalStorageKey: key,
        zipFilename,
        integrityDigest: testHash(zipBytes),
        extractedDigest: manifestHash.digest("hex"),
        projectRootRelative: "app",
        ignoredFileCount: 3,
        eligibleFileCount: 1,
        extractedSize: sourceBytes.length
    };

    try {
        const loaded = await loadStagedUploadFiles(staged);
        assert.equal(loaded.files.length, 1);
        assert.equal(loaded.files[0].relativePath, "index.js");
        assert.equal(loaded.stats.uploadableFileCount, 1);
    } finally {
        await cleanupPaths(uploadDir, extractDir);
    }
});

test("staged upload integrity: changed ZIP is rejected", async () => {
    const key = `test-${crypto.randomUUID()}`;
    const uploadDir = path.join(UPLOADS_DIR, key);
    const extractDir = path.join(EXTRACTED_DIR, key);
    await fs.promises.mkdir(uploadDir, { recursive: true });
    await fs.promises.mkdir(extractDir, { recursive: true });

    const zipFilename = "staged.zip";
    await fs.promises.writeFile(path.join(uploadDir, zipFilename), "original");

    const staged = {
        internalStorageKey: key,
        zipFilename,
        integrityDigest: testHash(Buffer.from("different")),
        extractedDigest: testHash(Buffer.from("extract")),
        projectRootRelative: ".",
        ignoredFileCount: 0,
        eligibleFileCount: 0,
        extractedSize: 0
    };

    try {
        await assert.rejects(
            loadStagedUploadFiles(staged),
            (error) => error.code === "STAGED_UPLOAD_INTEGRITY_FAILED"
        );
    } finally {
        await cleanupPaths(uploadDir, extractDir);
    }
});
