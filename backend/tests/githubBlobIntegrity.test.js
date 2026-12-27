import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
    uploadFilesToRepository,
    replaceRepositorySnapshot
} from "../services/github.service.js";
import { collectProjectFileMetadata } from "../services/zip.service.js";

const computeGitBlobSha = (buf) => {
    const header = Buffer.from(`blob ${buf.length}\0`, "utf8");
    return crypto.createHash("sha1").update(header).update(buf).digest("hex");
};

const makeJsonResponse = (status, body) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" }
    });

const withMockGitHub = async (handler, fn) => {
    const origFetch = globalThis.fetch;
    const origToken = process.env.GITHUB_TOKEN;
    const origOrg = process.env.GITHUB_ORG;
    process.env.GITHUB_TOKEN = "ghp_test_token_placeholder";
    process.env.GITHUB_ORG = "DeployMindTest";
    globalThis.fetch = handler;
    try {
        return await fn();
    } finally {
        globalThis.fetch = origFetch;
        if (origToken === undefined) delete process.env.GITHUB_TOKEN;
        else process.env.GITHUB_TOKEN = origToken;
        if (origOrg === undefined) delete process.env.GITHUB_ORG;
        else process.env.GITHUB_ORG = origOrg;
    }
};

const createStandardMockHandler = ({
    blobsBySha = new Map(),
    existingTreeEntries = [],
    repoId = 1001,
    headSha = "a".repeat(40),
    baseTreeSha = "b".repeat(40),
    blobOverride = null,
    onBlobRequest = null,
    onTreeRequest = null,
    onRefPatch = null
} = {}) => {
    let blobRequests = 0;
    let maxInFlightBlobs = 0;
    let inFlightBlobs = 0;
    let lastTreeBody = null;
    let lastCommitBody = null;

    const handler = async (url, init = {}) => {
        const parsed = new URL(url);
        const method = String(init.method || "GET").toUpperCase();
        const pathname = parsed.pathname;

        if (pathname.endsWith("/git/ref/heads/main") && method === "GET") {
            return makeJsonResponse(200, { object: { sha: headSha } });
        }
        if (pathname.endsWith(`/git/commits/${headSha}`) && method === "GET") {
            return makeJsonResponse(200, { sha: headSha, tree: { sha: baseTreeSha } });
        }
        if (pathname.endsWith(`/git/trees/${baseTreeSha}`) && method === "GET") {
            return makeJsonResponse(200, {
                sha: baseTreeSha,
                truncated: false,
                tree: existingTreeEntries
            });
        }
        if (pathname.endsWith("/repos/DeployMindTest/test-repo") && method === "GET") {
            return makeJsonResponse(200, {
                id: repoId,
                name: "test-repo",
                owner: { login: "DeployMindTest" }
            });
        }
        if (pathname.endsWith("/git/blobs") && method === "POST") {
            blobRequests += 1;
            inFlightBlobs += 1;
            maxInFlightBlobs = Math.max(maxInFlightBlobs, inFlightBlobs);
            try {
                const body = JSON.parse(init.body || "{}");
                const buf = Buffer.from(body.content || "", "base64");
                if (typeof onBlobRequest === "function") {
                    await onBlobRequest({ buf, body, blobRequests });
                }
                const realSha = computeGitBlobSha(buf);
                const returnedSha = typeof blobOverride === "function"
                    ? blobOverride({ buf, realSha, blobRequests })
                    : realSha;
                blobsBySha.set(returnedSha, buf);
                return makeJsonResponse(201, { sha: returnedSha });
            } finally {
                inFlightBlobs -= 1;
            }
        }
        if (pathname.endsWith("/git/trees") && method === "POST") {
            lastTreeBody = JSON.parse(init.body || "{}");
            if (typeof onTreeRequest === "function") {
                onTreeRequest(lastTreeBody);
            }
            return makeJsonResponse(201, { sha: "c".repeat(40), tree: lastTreeBody.tree });
        }
        if (pathname.endsWith("/git/commits") && method === "POST") {
            lastCommitBody = JSON.parse(init.body || "{}");
            return makeJsonResponse(201, { sha: "d".repeat(40), tree: { sha: "c".repeat(40) } });
        }
        if (pathname.endsWith("/git/refs/heads/main") && method === "PATCH") {
            const body = JSON.parse(init.body || "{}");
            if (typeof onRefPatch === "function") {
                onRefPatch(body);
            }
            return makeJsonResponse(200, { object: { sha: body.sha } });
        }

        return makeJsonResponse(404, { message: `Unhandled mock: ${method} ${pathname}` });
    };

    return {
        handler,
        blobsBySha,
        getStats: () => ({ blobRequests, maxInFlightBlobs, lastTreeBody, lastCommitBody })
    };
};

test("Phase 11.14A: metadata-only files with different contents produce distinct blobs matching exact bytes", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dm-blob-diff-"));
    try {
        const specs = [
            { name: "package.json", data: Buffer.from(JSON.stringify({ name: "portfolio" })) },
            { name: "index.html", data: Buffer.from("<!doctype html><html></html>") },
            { name: "src/app.js", data: Buffer.from("export const ok = true;") },
            { name: "src/style.css", data: Buffer.from("body { margin: 0; }") }
        ];
        for (const s of specs) {
            const p = path.join(tmpDir, s.name);
            await fs.promises.mkdir(path.dirname(p), { recursive: true });
            await fs.promises.writeFile(p, s.data);
        }

        const metadataFiles = await collectProjectFileMetadata(tmpDir);
        assert.equal(metadataFiles.every((f) => !("content" in f)), true);

        const mock = createStandardMockHandler();
        await withMockGitHub(mock.handler, async () => {
            await uploadFilesToRepository("test-repo", metadataFiles, "main", "test commit");
        });

        const { blobRequests, lastTreeBody } = mock.getStats();
        assert.equal(blobRequests, specs.length, "Each distinct metadata-only file must upload its own blob");
        assert.equal(lastTreeBody.tree.length, specs.length);

        for (const s of specs) {
            const entry = lastTreeBody.tree.find((t) => t.path === s.name);
            assert.ok(entry, `Missing tree entry for ${s.name}`);
            assert.equal(entry.sha, computeGitBlobSha(s.data));
            assert.deepEqual(mock.blobsBySha.get(entry.sha), s.data);
        }
    } finally {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
});

test("Phase 11.14A: metadata-only files with identical contents safely share one blob", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dm-blob-same-"));
    try {
        const shared = Buffer.from("identical-content-payload");
        const unique = Buffer.from("unique-content-payload");
        await fs.promises.writeFile(path.join(tmpDir, "a.txt"), shared);
        await fs.promises.writeFile(path.join(tmpDir, "b.txt"), shared);
        await fs.promises.writeFile(path.join(tmpDir, "c.txt"), unique);

        const metadataFiles = await collectProjectFileMetadata(tmpDir);
        const mock = createStandardMockHandler();
        await withMockGitHub(mock.handler, async () => {
            await uploadFilesToRepository("test-repo", metadataFiles, "main", "dedup test");
        });

        const { blobRequests, lastTreeBody } = mock.getStats();
        assert.equal(blobRequests, 2, "Identical contents must reuse the same uploaded blob");
        const entryA = lastTreeBody.tree.find((t) => t.path === "a.txt");
        const entryB = lastTreeBody.tree.find((t) => t.path === "b.txt");
        const entryC = lastTreeBody.tree.find((t) => t.path === "c.txt");
        assert.equal(entryA.sha, entryB.sha);
        assert.notEqual(entryA.sha, entryC.sha);
        assert.equal(entryA.sha, computeGitBlobSha(shared));
        assert.equal(entryC.sha, computeGitBlobSha(unique));
    } finally {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
});

test("Phase 11.14A: buffered, mixed buffered + metadata-only, and legitimately empty files", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dm-blob-mixed-"));
    try {
        const metaPath = path.join(tmpDir, "meta.js");
        const emptyPath = path.join(tmpDir, "empty.txt");
        const metaBuf = Buffer.from("console.log('meta');");
        await fs.promises.writeFile(metaPath, metaBuf);
        await fs.promises.writeFile(emptyPath, Buffer.alloc(0));

        const files = [
            { relativePath: "buffered.txt", content: Buffer.from("buffered-data"), size: 13 },
            { relativePath: "meta.js", fullPath: metaPath, size: metaBuf.length },
            { relativePath: "empty.txt", fullPath: emptyPath, size: 0 }
        ];

        const mock = createStandardMockHandler();
        await withMockGitHub(mock.handler, async () => {
            await uploadFilesToRepository("test-repo", files, "main", "mixed test");
        });

        const { lastTreeBody } = mock.getStats();
        assert.equal(lastTreeBody.tree.find((t) => t.path === "buffered.txt").sha, computeGitBlobSha(Buffer.from("buffered-data")));
        assert.equal(lastTreeBody.tree.find((t) => t.path === "meta.js").sha, computeGitBlobSha(metaBuf));
        assert.equal(lastTreeBody.tree.find((t) => t.path === "empty.txt").sha, computeGitBlobSha(Buffer.alloc(0)));
    } finally {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
});

test("Phase 11.14A: missing or invalid file entry fails explicitly instead of uploading empty bytes", async () => {
    const missingFile = [
        { relativePath: "missing.js", fullPath: path.join(os.tmpdir(), `does-not-exist-${Date.now()}.js`), size: 10 }
    ];
    const invalidFile = [
        { relativePath: "orphan.js", size: 10 }
    ];

    const mock = createStandardMockHandler();
    await withMockGitHub(mock.handler, async () => {
        await assert.rejects(
            () => uploadFilesToRepository("test-repo", missingFile, "main"),
            (err) => err.code === "SOURCE_FILE_UNAVAILABLE"
        );
        await assert.rejects(
            () => uploadFilesToRepository("test-repo", invalidFile, "main"),
            (err) => err.code === "INVALID_UPLOAD_FILE"
        );
    });
    assert.equal(mock.getStats().blobRequests, 0);
});

test("Phase 11.14A: binary image alongside JSON, HTML, JS, CSS, and PDF files retains exact bytes", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dm-blob-multi-"));
    try {
        const specs = [
            { name: "hero.webp", data: Buffer.from("52494646100000005745425056503858", "hex") },
            { name: "package.json", data: Buffer.from('{"name":"portfolio","scripts":{"build":"vite build"}}') },
            { name: "index.html", data: Buffer.from("<!doctype html><div id='root'></div>") },
            { name: "src/main.js", data: Buffer.from("import './styles.css';") },
            { name: "src/styles.css", data: Buffer.from(".app { color: #000; }") },
            { name: "public/resume.pdf", data: Buffer.from("%PDF-1.4\n%test\n") }
        ];
        for (const s of specs) {
            const full = path.join(tmpDir, s.name);
            await fs.promises.mkdir(path.dirname(full), { recursive: true });
            await fs.promises.writeFile(full, s.data);
        }

        const metadataFiles = await collectProjectFileMetadata(tmpDir);
        const mock = createStandardMockHandler();
        await withMockGitHub(mock.handler, async () => {
            await uploadFilesToRepository("test-repo", metadataFiles, "main");
        });

        const { lastTreeBody } = mock.getStats();
        for (const s of specs) {
            const entry = lastTreeBody.tree.find((t) => t.path === s.name);
            assert.equal(entry.sha, computeGitBlobSha(s.data), `${s.name} must match its own bytes`);
            assert.deepEqual(mock.blobsBySha.get(entry.sha), s.data);
        }
    } finally {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
});

test("Phase 11.14A: uploaded-byte progress accurately counts metadata-only and deduplicated files", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dm-blob-prog-"));
    try {
        const a = Buffer.from("alpha-12345");
        const b = Buffer.from("beta-67890-extra");
        await fs.promises.writeFile(path.join(tmpDir, "a.txt"), a);
        await fs.promises.writeFile(path.join(tmpDir, "a-copy.txt"), a);
        await fs.promises.writeFile(path.join(tmpDir, "b.txt"), b);

        const metadataFiles = await collectProjectFileMetadata(tmpDir);
        const expectedTotalBytes = a.length + a.length + b.length;
        const events = [];

        const mock = createStandardMockHandler();
        await withMockGitHub(mock.handler, async () => {
            await uploadFilesToRepository("test-repo", metadataFiles, "main", "progress", {
                onProgress: (ev) => events.push(ev)
            });
        });

        assert.equal(events.length, 3);
        const last = events[events.length - 1];
        assert.equal(last.completedFiles, 3);
        assert.equal(last.totalFiles, 3);
        assert.equal(last.completedBytes, expectedTotalBytes);
        assert.equal(last.totalBytes, expectedTotalBytes);
    } finally {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
});

test("Phase 11.14A: replaceRepositorySnapshot preserves metadata-only changed files and reuses unchanged blobs", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dm-blob-snap-"));
    try {
        const unchangedBuf = Buffer.from("unchanged-content");
        const changedBuf = Buffer.from("updated-package-json-content");
        const unchangedPath = path.join(tmpDir, "keep.txt");
        const changedPath = path.join(tmpDir, "package.json");
        await fs.promises.writeFile(unchangedPath, unchangedBuf);
        await fs.promises.writeFile(changedPath, changedBuf);

        const files = await collectProjectFileMetadata(tmpDir);
        const mock = createStandardMockHandler({
            existingTreeEntries: [
                { path: "keep.txt", mode: "100644", type: "blob", sha: computeGitBlobSha(unchangedBuf) },
                { path: "package.json", mode: "100644", type: "blob", sha: "e".repeat(40) }
            ]
        });

        await withMockGitHub(mock.handler, async () => {
            const res = await replaceRepositorySnapshot({
                owner: "DeployMindTest",
                repoName: "test-repo",
                expectedRepositoryId: 1001,
                expectedCommitSha: "a".repeat(40),
                defaultBranch: "main",
                files
            });
            assert.equal(res.noChanges, false);
            assert.equal(res.uploadedFilesCountChanged, 1);
        });

        const { blobRequests, lastTreeBody } = mock.getStats();
        assert.equal(blobRequests, 1);
        assert.equal(lastTreeBody.tree.find((t) => t.path === "keep.txt").sha, computeGitBlobSha(unchangedBuf));
        assert.equal(lastTreeBody.tree.find((t) => t.path === "package.json").sha, computeGitBlobSha(changedBuf));
    } finally {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
});

test("Phase 11.14A: content-integrity check blocks upload when GitHub returns mismatched blob SHA", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dm-blob-badsha-"));
    try {
        await fs.promises.writeFile(path.join(tmpDir, "package.json"), JSON.stringify({ ok: true }));
        const files = await collectProjectFileMetadata(tmpDir);

        const mock = createStandardMockHandler({
            blobOverride: () => "f".repeat(40)
        });

        await withMockGitHub(mock.handler, async () => {
            await assert.rejects(
                () => uploadFilesToRepository("test-repo", files, "main"),
                (err) => err.code === "BLOB_CONTENT_INTEGRITY_MISMATCH"
            );
        });
    } finally {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
});

test("Phase 11.14A: bounded concurrency is respected for metadata-only batch uploads", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dm-blob-conc-"));
    try {
        for (let i = 0; i < 10; i += 1) {
            await fs.promises.writeFile(path.join(tmpDir, `file-${i}.js`), `export const n = ${i};`);
        }
        const files = await collectProjectFileMetadata(tmpDir);

        const mock = createStandardMockHandler({
            onBlobRequest: async () => {
                await new Promise((resolve) => setTimeout(resolve, 10));
            }
        });

        await withMockGitHub(mock.handler, async () => {
            await uploadFilesToRepository("test-repo", files, "main");
        });

        const { blobRequests, maxInFlightBlobs } = mock.getStats();
        assert.equal(blobRequests, 10);
        assert.ok(maxInFlightBlobs <= 4, `Expected concurrency <= 4, got ${maxInFlightBlobs}`);
    } finally {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
});
