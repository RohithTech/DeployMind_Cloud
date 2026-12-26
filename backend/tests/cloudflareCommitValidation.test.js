import test from "node:test";
import assert from "node:assert/strict";

import { verifyBranchHeadMatchesCommit } from "../services/providers/cloudflare.adapter.js";

test("verifyBranchHeadMatchesCommit passes when remote branch HEAD matches requested commit SHA", async () => {
    const sha = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
    const result = await verifyBranchHeadMatchesCommit({
        repoName: "demo-repo",
        branch: "main",
        requestedCommit: sha,
        getBranchHeadShaFn: async () => sha
    });

    assert.equal(result.verified, true);
    assert.equal(result.remoteHeadSha, sha);
});

test("verifyBranchHeadMatchesCommit normalizes casing and whitespace", async () => {
    const sha = "A1B2C3D4E5F6A1B2C3D4E5F6A1B2C3D4E5F6A1B2";
    const result = await verifyBranchHeadMatchesCommit({
        repoName: "demo-repo",
        branch: "main",
        requestedCommit: ` ${sha.toLowerCase()} `,
        getBranchHeadShaFn: async () => sha
    });

    assert.equal(result.verified, true);
    assert.equal(result.remoteHeadSha, sha.toLowerCase());
});

test("verifyBranchHeadMatchesCommit rejects historical commit mismatch without triggering deploy", async () => {
    await assert.rejects(
        () =>
            verifyBranchHeadMatchesCommit({
                repoName: "demo-repo",
                branch: "main",
                requestedCommit: "1111111111111111111111111111111111111111",
                getBranchHeadShaFn: async () => "2222222222222222222222222222222222222222"
            }),
        (err) => {
            assert.equal(err.code, "COMMIT_SHA_MISMATCH");
            assert.equal(err.retryable, false);
            assert.match(err.message, /does not match requested commit/i);
            return true;
        }
    );
});

test("verifyBranchHeadMatchesCommit fails closed when remote SHA lookup throws", async () => {
    await assert.rejects(
        () =>
            verifyBranchHeadMatchesCommit({
                repoName: "demo-repo",
                branch: "main",
                requestedCommit: "1111111111111111111111111111111111111111",
                getBranchHeadShaFn: async () => {
                    throw new Error("secret_token_should_not_leak");
                }
            }),
        (err) => {
            assert.equal(err.code, "COMMIT_VERIFICATION_FAILED");
            assert.equal(err.retryable, false);
            assert.doesNotMatch(err.message, /secret_token_should_not_leak/);
            return true;
        }
    );
});

test("verifyBranchHeadMatchesCommit fails closed when remote SHA is null", async () => {
    await assert.rejects(
        () =>
            verifyBranchHeadMatchesCommit({
                repoName: "demo-repo",
                branch: "main",
                requestedCommit: "1111111111111111111111111111111111111111",
                getBranchHeadShaFn: async () => null
            }),
        (err) => {
            assert.equal(err.code, "COMMIT_VERIFICATION_FAILED");
            assert.equal(err.retryable, false);
            return true;
        }
    );
});

test("verifyBranchHeadMatchesCommit fails closed when repoName is missing", async () => {
    await assert.rejects(
        () =>
            verifyBranchHeadMatchesCommit({
                repoName: "",
                branch: "main",
                requestedCommit: "1111111111111111111111111111111111111111",
                getBranchHeadShaFn: async () => "1111111111111111111111111111111111111111"
            }),
        (err) => {
            assert.equal(err.code, "COMMIT_VERIFICATION_FAILED");
            assert.equal(err.retryable, false);
            return true;
        }
    );
});
