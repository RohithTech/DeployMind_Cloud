import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
    collectProjectFiles,
    collectProjectFileMetadata,
    hashProjectFilesStreaming,
    isBinaryAssetPath
} from "../services/zip.service.js";

const legacyInMemoryHash = (files) => {
    const hash = crypto.createHash("sha256");
    const sorted = [...files].sort((a, b) =>
        a.relativePath.localeCompare(b.relativePath)
    );
    for (const file of sorted) {
        hash.update(`${file.relativePath}\0${file.size}\0`);
        hash.update(file.content);
    }
    return hash.digest("hex");
};

test("collectProjectFileMetadata returns lightweight metadata without retaining Buffers", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dm-mem-test-"));
    try {
        await fs.promises.mkdir(path.join(tmpDir, "src"), { recursive: true });
        await fs.promises.mkdir(path.join(tmpDir, "node_modules", "pkg"), { recursive: true });
        await fs.promises.writeFile(path.join(tmpDir, "index.html"), "<h1>Hello</h1>");
        await fs.promises.writeFile(path.join(tmpDir, "src", "app.js"), "console.log('ok')");
        await fs.promises.writeFile(path.join(tmpDir, "node_modules", "pkg", "index.js"), "module.exports = {}");

        const metadata = await collectProjectFileMetadata(tmpDir);
        assert.equal(metadata.length, 2);

        for (const item of metadata) {
            assert.equal("content" in item, false, "Buffer content must not be retained");
            assert.equal(typeof item.relativePath, "string");
            assert.equal(typeof item.fullPath, "string");
            assert.ok(item.size > 0);
        }

        const relPaths = metadata.map((m) => m.relativePath).sort();
        assert.deepEqual(relPaths, ["index.html", "src/app.js"]);
    } finally {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
});

test("hashProjectFilesStreaming matches legacy in-memory digest identically", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dm-hash-test-"));
    try {
        const filesSpec = [
            { name: "b.txt", data: Buffer.from("second file content") },
            { name: "a.txt", data: Buffer.from("first file content") }
        ];
        const meta = [];
        const withContent = [];

        for (const spec of filesSpec) {
            const fullPath = path.join(tmpDir, spec.name);
            await fs.promises.writeFile(fullPath, spec.data);
            meta.push({ relativePath: spec.name, fullPath, size: spec.data.length });
            withContent.push({
                relativePath: spec.name,
                fullPath,
                size: spec.data.length,
                content: spec.data
            });
        }

        const streamingDigest = await hashProjectFilesStreaming(meta);
        const expectedDigest = legacyInMemoryHash(withContent);
        assert.equal(streamingDigest, expectedDigest);
    } finally {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
});

test("collectProjectFileMetadata still rejects embedded private key credentials", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dm-sec-test-"));
    try {
        await fs.promises.writeFile(
            path.join(tmpDir, "config.js"),
            "const k = '-----BEGIN RSA PRIVATE KEY-----\\nabc\\n-----END RSA PRIVATE KEY-----';"
        );
        await assert.rejects(
            () => collectProjectFileMetadata(tmpDir),
            (err) => err.code === "CREDENTIAL_DETECTED"
        );
    } finally {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
});

test("metadataForBinaryAssets retains text content for analysis but drops binary Buffers", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dm-bin-test-"));
    try {
        await fs.promises.writeFile(path.join(tmpDir, "package.json"), JSON.stringify({ name: "demo" }));
        await fs.promises.writeFile(path.join(tmpDir, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]));

        assert.equal(isBinaryAssetPath("logo.png"), true);
        assert.equal(isBinaryAssetPath("package.json"), false);

        const files = await collectProjectFiles(tmpDir, tmpDir, [], {
            metadataForBinaryAssets: true
        });
        const pkg = files.find((f) => f.relativePath === "package.json");
        const img = files.find((f) => f.relativePath === "logo.png");

        assert.ok(Buffer.isBuffer(pkg.content), "Text manifest content must be retained for analysis");
        assert.equal("content" in img, false, "Binary asset Buffer must not be retained in RAM");

        const digest = await hashProjectFilesStreaming(files);
        assert.equal(typeof digest, "string");
        assert.equal(digest.length, 64);
    } finally {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
});
