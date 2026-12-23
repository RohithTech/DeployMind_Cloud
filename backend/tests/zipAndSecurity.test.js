import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import zlib from "node:zlib";

import app from "../server.js";
import { extractAndValidateZip, MAX_EXTRACTED_FILES, MAX_UNCOMPRESSED_BYTES } from "../services/zip.service.js";
import {
    ValidationError,
    normalizeVisibility,
    isAllowedZipUpload,
    isRecognizedSourceFile,
    scanBufferForCredentials,
    shouldExcludeRelativePath
} from "../utils/fileValidator.js";
import { cleanupPaths, UPLOADS_DIR, EXTRACTED_DIR } from "../utils/cleanup.js";
import { buildZipBuffer } from "./testHelpers.js";

const buildCustomZipBuffer = (entries) => {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
        const nameBuf = Buffer.from(entry.name, "utf8");
        const rawBuf = Buffer.isBuffer(entry.content)
            ? entry.content
            : Buffer.from(String(entry.content ?? ""), "utf8");
        const method = entry.deflate ? 8 : 0;
        const dataBuf = entry.deflate ? zlib.deflateRawSync(rawBuf) : rawBuf;
        const crc = zlib.crc32(rawBuf) >>> 0;
        const uncompressedSize = entry.uncompressedSizeOverride ?? rawBuf.length;

        const localHeader = Buffer.alloc(30);
        localHeader.writeUInt32LE(0x04034b50, 0);
        localHeader.writeUInt16LE(20, 4);
        localHeader.writeUInt16LE(0, 6);
        localHeader.writeUInt16LE(method, 8);
        localHeader.writeUInt32LE(crc, 14);
        localHeader.writeUInt32LE(dataBuf.length, 18);
        localHeader.writeUInt32LE(uncompressedSize, 22);
        localHeader.writeUInt16LE(nameBuf.length, 26);

        localParts.push(localHeader, nameBuf, dataBuf);

        const centralHeader = Buffer.alloc(46);
        centralHeader.writeUInt32LE(0x02014b50, 0);
        centralHeader.writeUInt16LE((3 << 8) | 20, 4);
        centralHeader.writeUInt16LE(20, 6);
        centralHeader.writeUInt16LE(0, 8);
        centralHeader.writeUInt16LE(method, 10);
        centralHeader.writeUInt32LE(crc, 16);
        centralHeader.writeUInt32LE(dataBuf.length, 20);
        centralHeader.writeUInt32LE(uncompressedSize, 24);
        centralHeader.writeUInt16LE(nameBuf.length, 28);
        centralHeader.writeUInt32LE(entry.externalFileAttributes ?? 0, 38);
        centralHeader.writeUInt32LE(offset, 42);

        centralParts.push(centralHeader, nameBuf);
        offset += localHeader.length + nameBuf.length + dataBuf.length;
    }

    const centralDirBuf = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralDirBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);

    return Buffer.concat([...localParts, centralDirBuf, eocd]);
};

const withTempDir = async (fn) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "deploymind-zip-test-"));
    try {
        await fn(dir);
    } finally {
        await cleanupPaths(dir);
    }
};

const startServer = async () => {
    const capturedContexts = [];
    const server = http.createServer((req, res) => {
        res.on("finish", () => {
            if (req.uploadContext) {
                capturedContexts.push(req.uploadContext);
            }
        });
        return app(req, res);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    return {
        baseUrl: `http://127.0.0.1:${port}`,
        getLastUploadContext: () => capturedContexts.at(-1) || null,
        close: () => new Promise((resolve) => server.close(resolve))
    };
};

test("zip.service: validates magic bytes, empty files, oversized and corrupted archives", async () => {
    await withTempDir(async (dir) => {
        const extractDir = path.join(dir, "out");

        // Empty file
        const emptyZip = path.join(dir, "empty.zip");
        await fs.writeFile(emptyZip, Buffer.alloc(0));
        await assert.rejects(
            () => extractAndValidateZip(emptyZip, extractDir),
            (err) => err instanceof ValidationError && err.code === "INVALID_ZIP"
        );

        // Too short (< 4 bytes)
        const tinyZip = path.join(dir, "tiny.zip");
        await fs.writeFile(tinyZip, Buffer.from([0x50, 0x4b]));
        await assert.rejects(
            () => extractAndValidateZip(tinyZip, extractDir),
            (err) => err instanceof ValidationError && err.code === "INVALID_ZIP"
        );

        // Invalid signature (e.g. PNG header)
        const badSigZip = path.join(dir, "bad-sig.zip");
        await fs.writeFile(badSigZip, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));
        await assert.rejects(
            () => extractAndValidateZip(badSigZip, extractDir),
            (err) => err instanceof ValidationError && err.code === "INVALID_ZIP_SIGNATURE"
        );

        // Valid ZIP header magic bytes, but corrupted central directory
        const corruptZip = path.join(dir, "corrupt.zip");
        await fs.writeFile(corruptZip, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0xff]));
        await assert.rejects(
            () => extractAndValidateZip(corruptZip, extractDir),
            (err) => err instanceof ValidationError && err.code === "CORRUPTED_ZIP"
        );
    });
});

test("zip.service: blocks Zip Slip traversal, symlinks, zip bombs, and excessive file counts", async () => {
    await withTempDir(async (dir) => {
        // 1. Zip Slip relative parent traversal
        const slipZipPath = path.join(dir, "slip.zip");
        await fs.writeFile(slipZipPath, buildCustomZipBuffer([
            { name: "../outside.txt", content: "evil" }
        ]));
        await assert.rejects(
            () => extractAndValidateZip(slipZipPath, path.join(dir, "ext1")),
            (err) => err instanceof ValidationError && err.code === "ZIP_SLIP_DETECTED"
        );

        // 2. Zip Slip absolute path
        const absZipPath = path.join(dir, "abs.zip");
        await fs.writeFile(absZipPath, buildCustomZipBuffer([
            { name: "/etc/passwd", content: "root:x:0:0" }
        ]));
        await assert.rejects(
            () => extractAndValidateZip(absZipPath, path.join(dir, "ext2")),
            (err) => err instanceof ValidationError && err.code === "ZIP_SLIP_DETECTED"
        );

        // 3. Symlink entry (Unix mode 0o120000 in upper 16 bits)
        const symlinkZipPath = path.join(dir, "symlink.zip");
        await fs.writeFile(symlinkZipPath, buildCustomZipBuffer([
            {
                name: "link.txt",
                content: "/etc/hosts",
                externalFileAttributes: (0o120777 << 16) >>> 0
            }
        ]));
        await assert.rejects(
            () => extractAndValidateZip(symlinkZipPath, path.join(dir, "ext3")),
            (err) => err instanceof ValidationError && err.code === "SYMLINK_NOT_ALLOWED"
        );

        // 4. Zip Bomb (deflated 51 MB payload -> ~50 KB compressed)
        const bombZipPath = path.join(dir, "bomb.zip");
        await fs.writeFile(bombZipPath, buildCustomZipBuffer([
            {
                name: "huge.js",
                content: Buffer.alloc(MAX_UNCOMPRESSED_BYTES + 1024, 0x41),
                deflate: true
            }
        ]));
        await assert.rejects(
            () => extractAndValidateZip(bombZipPath, path.join(dir, "ext4")),
            (err) => err instanceof ValidationError && err.code === "ZIP_BOMB_DETECTED"
        );

        // 5. Too many files (> MAX_EXTRACTED_FILES)
        const manyEntries = Array.from({ length: MAX_EXTRACTED_FILES + 1 }, (_, i) => ({
            name: `f/file-${i}.js`,
            content: "x"
        }));
        const manyZipPath = path.join(dir, "many.zip");
        await fs.writeFile(manyZipPath, buildZipBuffer(manyEntries));
        await assert.rejects(
            () => extractAndValidateZip(manyZipPath, path.join(dir, "ext5")),
            (err) => err instanceof ValidationError && err.code === "TOO_MANY_FILES"
        );
    });
});

test("zip.service: unwraps __MACOSX, rejects empty/unrecognized projects, and detects credentials", async () => {
    await withTempDir(async (dir) => {
        // 1. Valid archive with __MACOSX metadata & excluded .env
        const validPath = path.join(dir, "valid.zip");
        await fs.writeFile(validPath, buildZipBuffer([
            { name: "__MACOSX/._index.html", content: "mac" },
            { name: "my-app/index.html", content: "<h1>Hi</h1>" },
            { name: "my-app/.env", content: "SECRET=123" },
            { name: "my-app/node_modules/x/index.js", content: "module.exports = 1;" }
        ]));
        const extracted = await extractAndValidateZip(validPath, path.join(dir, "ext-valid"));
        assert.equal(extracted.files.length, 1);
        assert.equal(extracted.files[0].relativePath, "index.html");

        // 2. Only excluded files -> EMPTY_PROJECT
        const emptyProjPath = path.join(dir, "only-excluded.zip");
        await fs.writeFile(emptyProjPath, buildZipBuffer([
            { name: ".env", content: "A=1" },
            { name: ".git/HEAD", content: "ref: refs/heads/main" }
        ]));
        await assert.rejects(
            () => extractAndValidateZip(emptyProjPath, path.join(dir, "ext-empty")),
            (err) => err instanceof ValidationError && err.code === "EMPTY_PROJECT"
        );

        // 3. Only unrecognized binary/data extensions -> NO_VALID_SOURCE_FILES
        const noSourcePath = path.join(dir, "no-src.zip");
        await fs.writeFile(noSourcePath, buildZipBuffer([
            { name: "data.bin", content: "binary" }
        ]));
        await assert.rejects(
            () => extractAndValidateZip(noSourcePath, path.join(dir, "ext-nosrc")),
            (err) => err instanceof ValidationError && err.code === "NO_VALID_SOURCE_FILES"
        );

        // 4. Hardcoded credential detected -> CREDENTIAL_DETECTED
        const leakPath = path.join(dir, "leak.zip");
        const fakePat = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2";
        await fs.writeFile(leakPath, buildZipBuffer([
            { name: "config.js", content: `export const token = "${fakePat}";` }
        ]));
        await assert.rejects(
            () => extractAndValidateZip(leakPath, path.join(dir, "ext-leak")),
            (err) => err instanceof ValidationError && err.code === "CREDENTIAL_DETECTED"
        );
    });
});

test("fileValidator helpers: visibility, MIME checks, recognized manifests, and credential scan edge cases", () => {
    assert.equal(normalizeVisibility(undefined), "private");
    assert.equal(normalizeVisibility(" PUBLIC "), "public");
    assert.throws(() => normalizeVisibility(123), (err) => err.code === "INVALID_VISIBILITY");
    assert.throws(() => normalizeVisibility("internal"), (err) => err.code === "INVALID_VISIBILITY");

    assert.equal(isAllowedZipUpload(null), false);
    assert.equal(isAllowedZipUpload({ originalname: "app.tar.gz", mimetype: "application/gzip" }), false);
    assert.equal(isAllowedZipUpload({ originalname: "app.zip", mimetype: "text/plain" }), false);
    assert.equal(isAllowedZipUpload({ originalname: "app.zip", mimetype: "application/zip" }), true);

    assert.equal(isRecognizedSourceFile("Dockerfile"), true);
    assert.equal(isRecognizedSourceFile("Procfile"), true);
    assert.equal(isRecognizedSourceFile("app.jsx"), true);
    assert.equal(isRecognizedSourceFile("archive.dat"), false);

    assert.equal(shouldExcludeRelativePath(""), true);
    assert.equal(shouldExcludeRelativePath("node_modules"), true);
    assert.equal(shouldExcludeRelativePath(".env.example"), false);
    assert.equal(shouldExcludeRelativePath(".env.production"), true);

    // Binary buffer with null byte and oversized buffer (>1MB) are skipped safely
    scanBufferForCredentials(Buffer.from([0x00, 0x01, 0x02]), "img.png");
    scanBufferForCredentials(Buffer.alloc(1024 * 1024 + 5, 0x41), "large.js");

    const prevToken = process.env.GITHUB_TOKEN;
    try {
        process.env.GITHUB_TOKEN = "mock_active_secret_token_for_unit_test";
        assert.throws(
            () => scanBufferForCredentials(Buffer.from("token=mock_active_secret_token_for_unit_test"), "src/env.js"),
            (err) => err.code === "CREDENTIAL_DETECTED"
        );
    } finally {
        if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
        else process.env.GITHUB_TOKEN = prevToken;
    }

    assert.throws(
        () => scanBufferForCredentials(Buffer.from("-----BEGIN RSA PRIVATE KEY-----\nabc"), "key.txt"),
        (err) => err.code === "CREDENTIAL_DETECTED"
    );
});

test("HTTP server & upload middleware: health check, invalid JSON, 404, non-ZIP rejection, and temp cleanup", async () => {
    const server = await startServer();
    try {
        // GET /
        const rootRes = await fetch(`${server.baseUrl}/`);
        const rootBody = await rootRes.json();
        assert.equal(rootRes.status, 200);
        assert.equal(rootBody.success, true);

        // 400 INVALID_JSON
        const badJsonRes = await fetch(`${server.baseUrl}/api/rulebased/analyze-error`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{ broken"
        });
        const badJsonBody = await badJsonRes.json();
        assert.equal(badJsonRes.status, 400);
        assert.equal(badJsonBody.code, "INVALID_JSON");

        // 404 ROUTE_NOT_FOUND
        const notFoundRes = await fetch(`${server.baseUrl}/api/nonexistent/route`);
        const notFoundBody = await notFoundRes.json();
        assert.equal(notFoundRes.status, 404);
        assert.equal(notFoundBody.code, "ROUTE_NOT_FOUND");

        // Non-ZIP file rejected by upload middleware + per-request temp cleanup
        const badFileForm = new FormData();
        badFileForm.append("file", new Blob(["hello"], { type: "text/plain" }), "readme.txt");
        const badFileRes = await fetch(`${server.baseUrl}/api/projects/analyze`, {
            method: "POST",
            body: badFileForm
        });
        const badFileBody = await badFileRes.json();
        assert.equal(badFileRes.status, 400);
        assert.equal(badFileBody.code, "UNSUPPORTED_FILE_TYPE");

        const rejectedCtx = server.getLastUploadContext();
        assert.ok(rejectedCtx?.uploadId);
        assert.ok(rejectedCtx.uploadDir.startsWith(UPLOADS_DIR));
        assert.ok(rejectedCtx.extractDir.startsWith(EXTRACTED_DIR));
        await assert.rejects(() => fs.access(rejectedCtx.uploadDir), { code: "ENOENT" });
        await assert.rejects(() => fs.access(rejectedCtx.extractDir), { code: "ENOENT" });

        // Valid ZIP upload processed and per-request temp directories cleaned in finally
        const validZipBuf = buildZipBuffer([
            { name: "index.html", content: "<!doctype html><html><body><h1>OK</h1></body></html>" }
        ]);
        const validForm = new FormData();
        validForm.append("file", new Blob([validZipBuf], { type: "application/zip" }), "site.zip");
        const validRes = await fetch(`${server.baseUrl}/api/projects/analyze`, {
            method: "POST",
            body: validForm
        });
        const validBody = await validRes.json();
        assert.equal(validRes.status, 200);
        assert.equal(validBody.framework, "HTML/CSS/JS");

        const validCtx = server.getLastUploadContext();
        assert.ok(validCtx?.uploadId);
        assert.notEqual(validCtx.uploadId, rejectedCtx.uploadId);
        await assert.rejects(() => fs.access(validCtx.uploadDir), { code: "ENOENT" });
        await assert.rejects(() => fs.access(validCtx.extractDir), { code: "ENOENT" });
    } finally {
        await server.close();
    }
});
