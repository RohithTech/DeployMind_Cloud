import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import yauzl from "yauzl";

import {
    ValidationError,
    validateZipFileSignature,
    shouldExcludeRelativePath,
    isRecognizedSourceFile,
    scanBufferForCredentials
} from "../utils/fileValidator.js";
import { UPLOAD_LIMITS } from "../utils/uploadConfig.js";

export const MAX_EXTRACTED_FILES = UPLOAD_LIMITS.maxSourceFiles;
export const MAX_UNCOMPRESSED_BYTES = UPLOAD_LIMITS.maxExtractedBytes;
export const MAX_ZIP_ENTRIES = UPLOAD_LIMITS.maxZipEntries;
export const MAX_SOURCE_FILE_BYTES = UPLOAD_LIMITS.maxSourceFileBytes;

const isSymlinkEntry = (entry) => {
    const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
    return unixMode === 0o120000;
};

const sanitizeAndResolveEntryPath = (extractDir, rawFileName) => {
    if (typeof rawFileName !== "string" || rawFileName.includes("\0")) {
        throw new ValidationError(
            "Invalid file path detected in ZIP archive.",
            400,
            "INVALID_ZIP_PATH"
        );
    }

    const normalized = rawFileName.replace(/\\/g, "/");
    const isDirectory = normalized.endsWith("/");
    const trimmed = normalized.replace(/^\/+|\/+$/g, "");

    if (!trimmed) {
        return { isDirectory: true, targetPath: extractDir, relativePosix: "" };
    }

    // Reject absolute paths, Windows drive letters, or parent traversal segments
    if (
        normalized.startsWith("/") ||
        /^[a-zA-Z]:/.test(normalized) ||
        trimmed.split("/").some((segment) => segment === ".." || segment === ".")
    ) {
        throw new ValidationError(
            `Unsafe path traversal entry detected in ZIP: "${rawFileName}".`,
            400,
            "ZIP_SLIP_DETECTED"
        );
    }

    const resolvedExtractDir = path.resolve(extractDir);
    const targetPath = path.resolve(resolvedExtractDir, ...trimmed.split("/"));

    if (
        targetPath !== resolvedExtractDir &&
        !targetPath.startsWith(resolvedExtractDir + path.sep)
    ) {
        throw new ValidationError(
            `Unsafe path escape detected in ZIP: "${rawFileName}".`,
            400,
            "ZIP_SLIP_DETECTED"
        );
    }

    return {
        isDirectory,
        targetPath,
        relativePosix: trimmed
    };
};

const openZipAsync = (zipPath) => {
    return new Promise((resolve, reject) => {
        yauzl.open(zipPath, { lazyEntries: true, decodeStrings: true }, (err, zipfile) => {
            if (err) {
                return reject(
                    new ValidationError(
                        `Invalid or corrupted ZIP archive: ${err.message}`,
                        400,
                        "CORRUPTED_ZIP"
                    )
                );
            }
            return resolve(zipfile);
        });
    });
};

const extractEntryStream = (zipfile, entry, targetPath, state) => {
    return new Promise((resolve, reject) => {
        zipfile.openReadStream(entry, (err, readStream) => {
            if (err) {
                return reject(
                    new ValidationError(
                        `Failed to read ZIP entry "${entry.fileName}": ${err.message}`,
                        400,
                        "CORRUPTED_ZIP"
                    )
                );
            }

            const writeStream = fs.createWriteStream(targetPath);
            let settled = false;

            const fail = (error) => {
                if (settled) return;
                settled = true;
                readStream.destroy();
                writeStream.destroy();
                reject(error);
            };

            readStream.on("data", (chunk) => {
                state.totalBytes += chunk.length;
                if (state.totalBytes > MAX_UNCOMPRESSED_BYTES) {
                    fail(
                        new ValidationError(
                            `ZIP archive exceeds maximum uncompressed size limit (${UPLOAD_LIMITS.maxExtractedSizeLabel}).`,
                            400,
                            "ZIP_BOMB_DETECTED"
                        )
                    );
                }
            });

            readStream.on("error", (streamErr) => {
                fail(
                    new ValidationError(
                        `Corrupted ZIP entry "${entry.fileName}": ${streamErr.message}`,
                        400,
                        "CORRUPTED_ZIP"
                    )
                );
            });

            writeStream.on("error", (fsErr) => {
                fail(fsErr);
            });

            writeStream.on("finish", () => {
                if (!settled) {
                    settled = true;
                    resolve();
                }
            });

            readStream.pipe(writeStream);
        });
    });
};

const resolveProjectRoot = async (extractDir) => {
    let currentDir = path.resolve(extractDir);

    while (true) {
        const entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
        const visibleEntries = entries.filter(
            (item) => item.name.toLowerCase() !== "__macosx" && item.name.toLowerCase() !== ".ds_store"
        );

        if (visibleEntries.length === 1 && visibleEntries[0].isDirectory()) {
            const candidate = path.join(currentDir, visibleEntries[0].name);
            // Do not unwrap excluded folders like .git or node_modules as the project root
            if (shouldExcludeRelativePath(visibleEntries[0].name)) {
                break;
            }
            currentDir = candidate;
        } else {
            break;
        }
    }

    return currentDir;
};

/**
 * Computes the canonical SHA-256 digest over extracted project files using
 * per-file streaming so the full project is never buffered in RAM.
 * Matches the exact format of the legacy in-memory digest:
 * sorted by relativePath, hashing `${relativePath}\0${size}\0` + file bytes.
 */
export const hashProjectFilesStreaming = async (files) => {
    const hash = crypto.createHash("sha256");
    const sorted = [...files].sort((a, b) =>
        a.relativePath.localeCompare(b.relativePath)
    );

    for (const file of sorted) {
        hash.update(`${file.relativePath}\0${file.size}\0`);
        if (Buffer.isBuffer(file.content)) {
            hash.update(file.content);
        } else if (typeof file.content === "string") {
            hash.update(file.content);
        } else {
            await new Promise((resolve, reject) => {
                const stream = fs.createReadStream(file.fullPath);
                stream.on("data", (chunk) => hash.update(chunk));
                stream.on("end", resolve);
                stream.on("error", reject);
            });
        }
    }

    return hash.digest("hex");
};

/**
 * Traverses an extracted project directory, enforces symlink/size/exclusion rules,
 * runs credential scanning per file, and returns lightweight metadata objects
 * WITHOUT retaining file Buffers in memory.
 */
export const collectProjectFileMetadata = async (
    rootDir,
    currentDir = rootDir,
    collected = []
) => collectProjectFiles(rootDir, currentDir, collected, { includeContent: false });

const BINARY_ASSET_EXTS = new Set([
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".tiff",
    ".woff", ".woff2", ".ttf", ".eot", ".otf",
    ".mp3", ".mp4", ".wav", ".ogg", ".webm",
    ".pdf", ".zip", ".gz", ".tar", ".tgz", ".rar", ".7z",
    ".exe", ".dll", ".so", ".dylib", ".wasm", ".jar", ".class", ".pyc"
]);

export const isBinaryAssetPath = (relativePosixPath) =>
    BINARY_ASSET_EXTS.has(path.extname(String(relativePosixPath || "")).toLowerCase());

export const collectProjectFiles = async (
    rootDir,
    currentDir = rootDir,
    collected = [],
    options = {}
) => {
    const includeContent = options.includeContent !== false;
    const metadataForBinaryAssets = options.metadataForBinaryAssets === true;
    const entries = await fs.promises.readdir(currentDir, { withFileTypes: true });

    for (const entry of entries) {
        if (entry.isSymbolicLink()) {
            throw new ValidationError(
                `Symbolic link detected in extracted files: "${entry.name}".`,
                400,
                "SYMLINK_NOT_ALLOWED"
            );
        }

        const fullPath = path.join(currentDir, entry.name);
        const relativeOs = path.relative(rootDir, fullPath);
        const relativePosix = relativeOs.split(path.sep).join("/");

        if (shouldExcludeRelativePath(relativePosix)) {
            continue;
        }

        if (entry.isDirectory()) {
            await collectProjectFiles(rootDir, fullPath, collected, options);
        } else if (entry.isFile()) {
            const fileStats = await fs.promises.stat(fullPath);
            if (fileStats.size > MAX_SOURCE_FILE_BYTES) {
                throw new ValidationError(
                    `File "${relativePosix}" exceeds the ${UPLOAD_LIMITS.maxSourceFileSizeLabel} per-file limit supported by GitHub.`,
                    400,
                    "SOURCE_FILE_TOO_LARGE",
                    { file: relativePosix, sizeBytes: fileStats.size, maxBytes: MAX_SOURCE_FILE_BYTES }
                );
            }
            const content = await fs.promises.readFile(fullPath);
            scanBufferForCredentials(content, relativePosix);

            const record = {
                relativePath: relativePosix,
                fullPath,
                size: content.length
            };
            const retainContent =
                includeContent &&
                !(metadataForBinaryAssets && isBinaryAssetPath(relativePosix));
            if (retainContent) {
                record.content = content;
            }
            collected.push(record);
        }
    }

    return collected;
};

export const extractAndValidateZip = async (zipPath, extractDir, options = {}) => {
    await validateZipFileSignature(zipPath);
    await fs.promises.mkdir(extractDir, { recursive: true });

    const zipfile = await openZipAsync(zipPath);
    const state = {
        rawEntryCount: 0,
        ignoredEntryCount: 0,
        fileCount: 0,
        totalBytes: 0
    };

    try {
        await new Promise((resolve, reject) => {
            let processingError = null;

            zipfile.on("error", (err) => {
                const isPathTraversal = /invalid relative path|absolute path/i.test(err.message || "");
                processingError = new ValidationError(
                    isPathTraversal
                        ? `Unsafe path traversal entry detected in ZIP: ${err.message}`
                        : `Invalid or corrupted ZIP archive: ${err.message}`,
                    400,
                    isPathTraversal ? "ZIP_SLIP_DETECTED" : "CORRUPTED_ZIP"
                );
                reject(processingError);
            });

            zipfile.on("end", () => {
                if (!processingError) {
                    resolve();
                }
            });

            zipfile.on("entry", async (entry) => {
                try {
                    if (isSymlinkEntry(entry)) {
                        throw new ValidationError(
                            `Symbolic links are not permitted in ZIP archives: "${entry.fileName}".`,
                            400,
                            "SYMLINK_NOT_ALLOWED"
                        );
                    }

                    const { isDirectory, targetPath, relativePosix } = sanitizeAndResolveEntryPath(
                        extractDir,
                        entry.fileName
                    );

                    // Enforce safe raw archive-entry limit even for ignored directories
                    state.rawEntryCount += 1;
                    if (state.rawEntryCount > MAX_ZIP_ENTRIES) {
                        throw new ValidationError(
                            `ZIP archive exceeds maximum raw entry limit (${MAX_ZIP_ENTRIES}). Remove unnecessary folders like node_modules before zipping.`,
                            400,
                            "TOO_MANY_ZIP_ENTRIES"
                        );
                    }

                    // Exclude generated/ignored directories & secret files BEFORE extraction and BEFORE counting
                    if (relativePosix && shouldExcludeRelativePath(relativePosix)) {
                        state.ignoredEntryCount += 1;
                        zipfile.readEntry();
                        return;
                    }

                    if (isDirectory) {
                        await fs.promises.mkdir(targetPath, { recursive: true });
                        zipfile.readEntry();
                        return;
                    }

                    state.fileCount += 1;
                    if (state.fileCount > MAX_EXTRACTED_FILES) {
                        throw new ValidationError(
                            `ZIP archive exceeds maximum eligible source file count limit (${MAX_EXTRACTED_FILES}).`,
                            400,
                            "TOO_MANY_FILES"
                        );
                    }

                    if (entry.uncompressedSize > MAX_SOURCE_FILE_BYTES) {
                        throw new ValidationError(
                            `File "${relativePosix}" exceeds the ${UPLOAD_LIMITS.maxSourceFileSizeLabel} per-file limit supported by GitHub.`,
                            400,
                            "SOURCE_FILE_TOO_LARGE",
                            { file: relativePosix, sizeBytes: entry.uncompressedSize, maxBytes: MAX_SOURCE_FILE_BYTES }
                        );
                    }

                    if (entry.uncompressedSize > MAX_UNCOMPRESSED_BYTES) {
                        throw new ValidationError(
                            `ZIP archive exceeds maximum uncompressed size limit (${UPLOAD_LIMITS.maxExtractedSizeLabel}).`,
                            400,
                            "ZIP_BOMB_DETECTED"
                        );
                    }

                    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
                    await extractEntryStream(zipfile, entry, targetPath, state);
                    zipfile.readEntry();
                } catch (err) {
                    processingError = err;
                    try {
                        zipfile.close();
                    } catch {
                        // Ignore close errors
                    }
                    reject(err);
                }
            });

            zipfile.readEntry();
        });
    } finally {
        try {
            zipfile.close();
        } catch {
            // Already closed
        }
    }

    const projectRoot = await resolveProjectRoot(extractDir);
    const files = await collectProjectFiles(projectRoot, projectRoot, [], {
        metadataForBinaryAssets: options.metadataForBinaryAssets === true
    });

    if (files.length === 0) {
        throw new ValidationError(
            "Extracted project folder is empty or contains no uploadable files.",
            400,
            "EMPTY_PROJECT"
        );
    }

    const hasValidSourceFile = files.some((file) => isRecognizedSourceFile(file.relativePath));
    if (!hasValidSourceFile) {
        throw new ValidationError(
            "Extracted project does not contain any recognized source files.",
            400,
            "NO_VALID_SOURCE_FILES"
        );
    }

    return {
        extractDir,
        projectRoot,
        files,
        stats: {
            rawEntryCount: state.rawEntryCount,
            ignoredEntryCount: state.ignoredEntryCount,
            extractedFileCount: state.fileCount,
            uploadableFileCount: files.length,
            totalUncompressedBytes: state.totalBytes
        }
    };
};
