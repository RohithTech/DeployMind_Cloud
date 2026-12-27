import zlib from "node:zlib";
import { mock } from "node:test";
import mongoose from "mongoose";

import { User } from "../models/user.model.js";
import { RefreshToken } from "../models/refreshToken.model.js";
import { Project, NON_DELETED_PROJECT_STATUSES } from "../models/project.model.js";
import { ProjectVersion } from "../models/projectVersion.model.js";
import { DeletedProject } from "../models/deletedProject.model.js";
import { StagedUpload } from "../models/stagedUpload.model.js";
import { signAccessToken } from "../services/token.service.js";

const getByPath = (obj, dotPath) => {
    const parts = dotPath.split(".");
    let cur = obj;
    for (const part of parts) {
        if (cur === null || cur === undefined) return undefined;
        cur = cur[part];
    }
    return cur;
};

const setByPath = (obj, dotPath, value) => {
    const parts = dotPath.split(".");
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i += 1) {
        const part = parts[i];
        // Faithfully reproduce MongoDB PathNotViable (code 28) when writing dot-notation into null
        if (cur[part] === null) {
            const err = new Error(
                `Cannot create field '${parts[i + 1]}' in element {${part}: null}`
            );
            err.name = "MongoServerError";
            err.code = 28;
            err.codeName = "PathNotViable";
            throw err;
        }
        if (cur[part] === undefined) {
            cur[part] = {};
        } else if (typeof cur[part] !== "object" || Array.isArray(cur[part])) {
            const err = new Error(
                `Cannot create field '${parts[i + 1]}' in element {${part}: ${JSON.stringify(cur[part])}}`
            );
            err.name = "MongoServerError";
            err.code = 28;
            err.codeName = "PathNotViable";
            throw err;
        }
        cur = cur[part];
    }
    cur[parts[parts.length - 1]] = value;
};

const cloneDoc = (value) => {
    if (value === null || value === undefined || typeof value !== "object") {
        return value;
    }
    if (value instanceof mongoose.Types.ObjectId) {
        return new mongoose.Types.ObjectId(value.toHexString());
    }
    if (value instanceof Date) {
        return new Date(value.getTime());
    }
    if (Array.isArray(value)) {
        return value.map(cloneDoc);
    }
    const copy = {};
    for (const [k, v] of Object.entries(value)) {
        copy[k] = cloneDoc(v);
    }
    return copy;
};

const matchesFilter = (doc, filter = {}) => {
    for (const [key, cond] of Object.entries(filter)) {
        if (key === "$or" && Array.isArray(cond)) {
            if (!cond.some((sub) => matchesFilter(doc, sub))) return false;
            continue;
        }
        const val = getByPath(doc, key);
        if (cond instanceof RegExp) {
            if (typeof val !== "string" || !cond.test(val)) return false;
            continue;
        }
        if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof mongoose.Types.ObjectId) && !(cond instanceof Date)) {
            if ("$in" in cond && !cond.$in.map(String).includes(String(val))) return false;
            if ("$ne" in cond && String(val) === String(cond.$ne)) return false;
            if ("$exists" in cond) {
                const exists = val !== undefined;
                if (Boolean(cond.$exists) !== exists) return false;
            }
            if ("$gt" in cond) {
                const vTime = val instanceof Date ? val.getTime() : val;
                const cTime = cond.$gt instanceof Date ? cond.$gt.getTime() : cond.$gt;
                if (vTime === undefined || vTime === null || !(vTime > cTime)) return false;
            }
            if ("$gte" in cond) {
                const vTime = val instanceof Date ? val.getTime() : val;
                const cTime = cond.$gte instanceof Date ? cond.$gte.getTime() : cond.$gte;
                if (vTime === undefined || vTime === null || !(vTime >= cTime)) return false;
            }
            if ("$lt" in cond) {
                const vTime = val instanceof Date ? val.getTime() : val;
                const cTime = cond.$lt instanceof Date ? cond.$lt.getTime() : cond.$lt;
                if (vTime === undefined || vTime === null || !(vTime < cTime)) return false;
            }
            if ("$lte" in cond) {
                const vTime = val instanceof Date ? val.getTime() : val;
                const cTime = cond.$lte instanceof Date ? cond.$lte.getTime() : cond.$lte;
                if (vTime === undefined || vTime === null || !(vTime <= cTime)) return false;
            }
            if ("$type" in cond) {
                if (cond.$type === "number" && typeof val !== "number") return false;
                if (cond.$type === "string" && typeof val !== "string") return false;
            }
            continue;
        }
        if (cond === null) {
            if (val !== null && val !== undefined) return false;
            continue;
        }
        if (String(val) !== String(cond)) return false;
    }
    return true;
};

const applyUpdateOperators = (target, update = {}, { isInsert = false } = {}) => {
    if (!update || typeof update !== "object" || Array.isArray(update)) {
        return;
    }
    if (isInsert && update.$setOnInsert) {
        for (const [k, v] of Object.entries(update.$setOnInsert)) {
            setByPath(target, k, cloneDoc(v));
        }
    }
    if (update.$set) {
        for (const [k, v] of Object.entries(update.$set)) {
            setByPath(target, k, cloneDoc(v));
        }
    }
    if (update.$inc) {
        for (const [k, v] of Object.entries(update.$inc)) {
            const cur = getByPath(target, k);
            setByPath(target, k, (typeof cur === "number" ? cur : 0) + Number(v));
        }
    }
    if (update.$push) {
        for (const [k, v] of Object.entries(update.$push)) {
            const cur = getByPath(target, k);
            const arr = Array.isArray(cur) ? cur : [];
            if (v && typeof v === "object" && "$each" in v && Array.isArray(v.$each)) {
                arr.push(...v.$each.map(cloneDoc));
            } else {
                arr.push(cloneDoc(v));
            }
            setByPath(target, k, arr);
        }
    }
};

const makeChainableQuery = (resolveFn) => {
    let sortSpec = null;
    let skipCount = 0;
    let limitCount = null;
    let pendingPromise = null;
    const execute = () => {
        if (!pendingPromise) {
            pendingPromise = Promise.resolve().then(() =>
                resolveFn({ sortSpec, skipCount, limitCount })
            );
        }
        return pendingPromise;
    };
    const q = {
        sort(spec) { sortSpec = spec; return q; },
        skip(n) { skipCount = n; return q; },
        limit(n) { limitCount = n; return q; },
        select() { return q; },
        session() { return q; },
        lean() { return execute(); },
        exec() { return execute(); },
        then(onFulfilled, onRejected) { return execute().then(onFulfilled, onRejected); },
        catch(onRejected) { return execute().catch(onRejected); },
        finally(onFinally) { return execute().finally(onFinally); }
    };
    return q;
};

const checkUniqueIndexes = (docs, candidate, ignoreId = null) => {
    for (const existing of docs) {
        if (ignoreId && String(existing._id) === String(ignoreId)) continue;

        if (
            NON_DELETED_PROJECT_STATUSES.includes(candidate.status) &&
            NON_DELETED_PROJECT_STATUSES.includes(existing.status) &&
            String(existing.userId) === String(candidate.userId) &&
            existing.slug === candidate.slug
        ) {
            const err = new Error("E11000 duplicate key error: uniq_user_active_slug");
            err.code = 11000;
            err.keyPattern = { userId: 1, slug: 1 };
            throw err;
        }

        const cRepoId = getByPath(candidate, "github.repositoryId");
        const eRepoId = getByPath(existing, "github.repositoryId");
        if (typeof cRepoId === "number" && cRepoId === eRepoId) {
            const err = new Error("E11000 duplicate key error: uniq_github_repository_id");
            err.code = 11000;
            err.keyPattern = { "github.repositoryId": 1 };
            throw err;
        }

        const cSrvId = getByPath(candidate, "providers.render.serviceId");
        const eSrvId = getByPath(existing, "providers.render.serviceId");
        if (typeof cSrvId === "string" && cSrvId === eSrvId) {
            const err = new Error("E11000 duplicate key error: uniq_render_service_id");
            err.code = 11000;
            err.keyPattern = { "providers.render.serviceId": 1 };
            throw err;
        }

        const cCfName = getByPath(candidate, "providers.cloudflare.projectName");
        const eCfName = getByPath(existing, "providers.cloudflare.projectName");
        if (typeof cCfName === "string" && cCfName === eCfName) {
            const err = new Error("E11000 duplicate key error: uniq_cloudflare_project_name");
            err.code = 11000;
            err.keyPattern = { "providers.cloudflare.projectName": 1 };
            throw err;
        }

        const cCfId = getByPath(candidate, "providers.cloudflare.projectId");
        const eCfId = getByPath(existing, "providers.cloudflare.projectId");
        if (typeof cCfId === "string" && cCfId === eCfId) {
            const err = new Error("E11000 duplicate key error: uniq_cloudflare_project_id");
            err.code = 11000;
            err.keyPattern = { "providers.cloudflare.projectId": 1 };
            throw err;
        }
    }
};

/**
 * Installs isolated in-memory mocks for User, RefreshToken, and Project models
 * so HTTP integration tests exercise real JWT auth + ownership guards without
 * ever touching the MongoDB Atlas deploymind database.
 */
export const createInMemoryAuthAndProjectMocks = (options = {}) => {
    const savedJwtSecret = process.env.JWT_ACCESS_SECRET;
    const savedIssuer = process.env.JWT_ISSUER;
    const savedAudience = process.env.JWT_AUDIENCE;

    if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.length < 32) {
        process.env.JWT_ACCESS_SECRET = "test_super_strong_jwt_access_secret_at_least_32_chars";
    }
    process.env.JWT_ISSUER = process.env.JWT_ISSUER || "deploymind";
    process.env.JWT_AUDIENCE = process.env.JWT_AUDIENCE || "deploymind-client";

    const users = new Map();
    const activeSessions = new Set();
    const projects = [];
    const projectVersions = [];
    const deletedProjects = [];
    const stagedUploads = [];
    const mocks = [];

    const createTestUser = ({ role = "client", status = "active", name = "Test User", email = null } = {}) => {
        const id = new mongoose.Types.ObjectId();
        const sessionId = `sess-${String(id).slice(-8)}-${Math.random().toString(16).slice(2, 6)}`;
        const user = {
            _id: id,
            name,
            email: email || `${role}-${String(id).slice(-6)}@example.test`,
            role,
            status,
            tokenVersion: 0,
            passwordChangedAt: null
        };
        users.set(String(id), user);
        activeSessions.add(`${id}:${sessionId}`);
        const token = signAccessToken({
            userId: id,
            sessionId,
            tokenVersion: 0,
            role
        });
        return {
            user,
            id: String(id),
            sessionId,
            token,
            authHeader: { Authorization: `Bearer ${token}` }
        };
    };

    mocks.push(
        mock.method(User, "findById", (id) => ({
            lean: async () => users.get(String(id)) || null
        }))
    );

    mocks.push(
        mock.method(RefreshToken, "exists", async (filter) => {
            const key = `${filter.userId}:${filter.sessionId}`;
            return activeSessions.has(key) ? { _id: "mock-rt" } : null;
        })
    );

    mocks.push(
        mock.method(Project, "create", async (doc) => {
            const now = new Date();
            const record = {
                _id: new mongoose.Types.ObjectId(),
                userId: new mongoose.Types.ObjectId(String(doc.userId)),
                name: doc.name,
                slug: doc.slug,
                description: doc.description ?? null,
                visibility: doc.visibility || "private",
                detectedFramework: doc.detectedFramework ?? null,
                language: doc.language ?? null,
                projectType: doc.projectType ?? null,
                buildConfig: doc.buildConfig ? cloneDoc(doc.buildConfig) : {},
                github: doc.github ? cloneDoc(doc.github) : null,
                providers: doc.providers ? cloneDoc(doc.providers) : { render: null, cloudflare: null },
                status: doc.status || "active",
                deletedAt: doc.deletedAt ?? null,
                createdAt: now,
                updatedAt: now
            };
            checkUniqueIndexes(projects, record);
            projects.push(record);
            return { ...cloneDoc(record), toObject: () => cloneDoc(record) };
        })
    );

    mocks.push(
        mock.method(Project, "findOne", (filter) => makeChainableQuery(() => {
            const found = projects.find((p) => matchesFilter(p, filter));
            return found ? cloneDoc(found) : null;
        }))
    );

    mocks.push(
        mock.method(Project, "find", (filter) => makeChainableQuery(({ sortSpec, skipCount, limitCount }) => {
            let list = projects.filter((p) => matchesFilter(p, filter)).map(cloneDoc);
            if (sortSpec) {
                const [[field, dir]] = Object.entries(sortSpec);
                list.sort((a, b) => {
                    const av = a[field] instanceof Date ? a[field].getTime() : String(a[field] ?? "");
                    const bv = b[field] instanceof Date ? b[field].getTime() : String(b[field] ?? "");
                    if (av < bv) return dir === 1 ? -1 : 1;
                    if (av > bv) return dir === 1 ? 1 : -1;
                    return 0;
                });
            }
            if (skipCount > 0) list = list.slice(skipCount);
            if (limitCount !== null) list = list.slice(0, limitCount);
            return list;
        }))
    );

    mocks.push(
        mock.method(Project, "countDocuments", async (filter) =>
            projects.filter((p) => matchesFilter(p, filter)).length
        )
    );

    mocks.push(
        mock.method(Project, "findOneAndUpdate", (filter, update, opts = {}) => makeChainableQuery(() => {
            const idx = projects.findIndex((p) => matchesFilter(p, filter));
            if (idx === -1) return null;
            const candidate = cloneDoc(projects[idx]);
            if (update && update.$set) {
                for (const [k, v] of Object.entries(update.$set)) {
                    setByPath(candidate, k, v);
                }
            }
            candidate.updatedAt = new Date();
            checkUniqueIndexes(projects, candidate, candidate._id);
            projects[idx] = candidate;
            const returnAfter = opts.returnDocument === "after" || Boolean(opts.new);
            return returnAfter ? cloneDoc(candidate) : cloneDoc(projects[idx]);
        }))
    );

    mocks.push(
        mock.method(Project, "deleteOne", async (filter) => {
            const idx = projects.findIndex((p) => matchesFilter(p, filter));
            if (idx === -1) return { deletedCount: 0 };
            projects.splice(idx, 1);
            return { deletedCount: 1 };
        })
    );

    mocks.push(
        mock.method(Project, "updateOne", async (filter, update) => {
            const idx = projects.findIndex((p) => matchesFilter(p, filter));
            if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
            const candidate = cloneDoc(projects[idx]);
            applyUpdateOperators(candidate, update);
            candidate.updatedAt = new Date();
            projects[idx] = candidate;
            return { matchedCount: 1, modifiedCount: 1 };
        })
    );

    // Mock mongoose.connection.startSession so transactional services
    // (createProjectVersion, archiveDeletedProject) execute deterministically
    // against in-memory mocks instead of waiting 10s for MongoDB buffering.
    mocks.push(
        mock.method(mongoose.connection, "startSession", async () => ({
            withTransaction: async (fn) => fn(),
            endSession: async () => {},
            abortTransaction: async () => {},
            commitTransaction: async () => {},
            inTransaction: () => true
        }))
    );

    // ProjectVersion in-memory mock (prevents 10s Mongoose buffering timeouts during upload tests)
    const normalizeVersionDoc = (doc) => {
        const now = new Date();
        const cloned = cloneDoc(doc || {});
        if (!cloned._id) cloned._id = new mongoose.Types.ObjectId();
        if (Array.isArray(cloned.versions)) {
            cloned.versions = cloned.versions.map((v) => {
                const entry = cloneDoc(v);
                if (!entry._id) entry._id = new mongoose.Types.ObjectId();
                return entry;
            });
        }
        cloned.createdAt = cloned.createdAt || now;
        cloned.updatedAt = cloned.updatedAt || now;
        return cloned;
    };

    mocks.push(
        mock.method(ProjectVersion, "findOne", (filter) => makeChainableQuery(() => {
            const found = projectVersions.find((v) => matchesFilter(v, filter));
            return found ? cloneDoc(found) : null;
        }))
    );

    mocks.push(
        mock.method(ProjectVersion, "find", (filter) => makeChainableQuery(() =>
            projectVersions.filter((v) => matchesFilter(v, filter)).map(cloneDoc)
        ))
    );

    mocks.push(
        mock.method(ProjectVersion, "deleteOne", async (filter) => {
            const idx = projectVersions.findIndex((v) => matchesFilter(v, filter));
            if (idx === -1) return { deletedCount: 0 };
            projectVersions.splice(idx, 1);
            return { deletedCount: 1 };
        })
    );

    mocks.push(
        mock.method(ProjectVersion, "create", async (input) => {
            if (Array.isArray(input)) {
                const created = input.map((doc) => {
                    const rec = normalizeVersionDoc(doc);
                    projectVersions.push(rec);
                    return { ...cloneDoc(rec), toObject: () => cloneDoc(rec) };
                });
                return created;
            }
            const rec = normalizeVersionDoc(input);
            projectVersions.push(rec);
            return { ...cloneDoc(rec), toObject: () => cloneDoc(rec) };
        })
    );

    mocks.push(
        mock.method(ProjectVersion, "updateOne", async (filter, update) => {
            const idx = projectVersions.findIndex((v) => matchesFilter(v, filter));
            if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
            const candidate = cloneDoc(projectVersions[idx]);
            applyUpdateOperators(candidate, update);
            if (Array.isArray(candidate.versions)) {
                candidate.versions = candidate.versions.map((v) =>
                    v && !v._id ? { ...v, _id: new mongoose.Types.ObjectId() } : v
                );
            }
            candidate.updatedAt = new Date();
            projectVersions[idx] = candidate;
            return { matchedCount: 1, modifiedCount: 1 };
        })
    );

    mocks.push(
        mock.method(ProjectVersion, "aggregate", (pipeline = []) => makeChainableQuery(() => {
            const matchStage = pipeline.find((s) => s && s.$match);
            const matched = matchStage
                ? projectVersions.filter((v) => matchesFilter(v, matchStage.$match))
                : projectVersions;
            if (matched.length === 0) return [];
            const doc = matched[0];
            const versions = Array.isArray(doc.versions) ? doc.versions : [];
            const hasCount = pipeline.some((s) => s && s.$project && (s.$project.totalCount || s.$project.count));
            if (hasCount) {
                return [{
                    _id: doc._id,
                    projectId: doc.projectId,
                    totalCount: versions.length,
                    count: versions.length,
                    versions: cloneDoc(versions)
                }];
            }
            return matched.map(cloneDoc);
        }))
    );

    // DeletedProject in-memory mock (supports soft-delete archival without real MongoDB)
    mocks.push(
        mock.method(DeletedProject, "findOne", (filter) => makeChainableQuery(() => {
            const found = deletedProjects.find((d) => matchesFilter(d, filter));
            return found ? cloneDoc(found) : null;
        }))
    );

    mocks.push(
        mock.method(DeletedProject, "findOneAndUpdate", (filter, update, opts = {}) => makeChainableQuery(() => {
            const idx = deletedProjects.findIndex((d) => matchesFilter(d, filter));
            if (idx === -1) {
                if (!opts.upsert) return null;
                const now = new Date();
                const created = {
                    _id: new mongoose.Types.ObjectId(),
                    createdAt: now,
                    updatedAt: now
                };
                for (const [k, v] of Object.entries(filter || {})) {
                    if (!k.startsWith("$") && (v === null || typeof v !== "object" || v instanceof mongoose.Types.ObjectId)) {
                        setByPath(created, k, cloneDoc(v));
                    }
                }
                applyUpdateOperators(created, update, { isInsert: true });
                deletedProjects.push(created);
                return cloneDoc(created);
            }
            const candidate = cloneDoc(deletedProjects[idx]);
            applyUpdateOperators(candidate, update, { isInsert: false });
            candidate.updatedAt = new Date();
            deletedProjects[idx] = candidate;
            const returnAfter = opts.returnDocument === "after" || Boolean(opts.new);
            return returnAfter ? cloneDoc(candidate) : cloneDoc(deletedProjects[idx]);
        }))
    );

    // StagedUpload in-memory mock (supports POST /api/projects/analyze with stageUploads: true)
    mocks.push(
        mock.method(StagedUpload, "countDocuments", async (filter) =>
            stagedUploads.filter((s) => matchesFilter(s, filter)).length
        )
    );

    mocks.push(
        mock.method(StagedUpload, "create", async (doc) => {
            const now = new Date();
            const record = {
                _id: new mongoose.Types.ObjectId(),
                ...cloneDoc(doc || {}),
                createdAt: now,
                updatedAt: now
            };
            stagedUploads.push(record);
            return { ...cloneDoc(record), toObject: () => cloneDoc(record) };
        })
    );

    mocks.push(
        mock.method(StagedUpload, "findOne", (filter) => makeChainableQuery(() => {
            const found = stagedUploads.find((s) => matchesFilter(s, filter));
            return found ? cloneDoc(found) : null;
        }))
    );

    mocks.push(
        mock.method(StagedUpload, "find", (filter) => makeChainableQuery(() =>
            stagedUploads.filter((s) => matchesFilter(s, filter)).map(cloneDoc)
        ))
    );

    mocks.push(
        mock.method(StagedUpload, "findOneAndUpdate", (filter, update, opts = {}) => makeChainableQuery(() => {
            const idx = stagedUploads.findIndex((s) => matchesFilter(s, filter));
            if (idx === -1) return null;
            const candidate = cloneDoc(stagedUploads[idx]);
            applyUpdateOperators(candidate, update);
            candidate.updatedAt = new Date();
            stagedUploads[idx] = candidate;
            const returnAfter = opts.returnDocument === "after" || Boolean(opts.new);
            return returnAfter ? cloneDoc(candidate) : cloneDoc(stagedUploads[idx]);
        }))
    );

    mocks.push(
        mock.method(StagedUpload, "updateOne", async (filter, update) => {
            const idx = stagedUploads.findIndex((s) => matchesFilter(s, filter));
            if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
            const candidate = cloneDoc(stagedUploads[idx]);
            applyUpdateOperators(candidate, update);
            candidate.updatedAt = new Date();
            stagedUploads[idx] = candidate;
            return { matchedCount: 1, modifiedCount: 1 };
        })
    );

    const defaultAdmin = options.createAdmin ? createTestUser({ role: "admin", name: "Admin User" }) : null;
    const defaultClient = options.createClient !== false ? createTestUser({ role: "client", name: "Client User" }) : null;

    const restore = () => {
        for (const m of mocks) m.mock.restore();
        if (savedJwtSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
        else process.env.JWT_ACCESS_SECRET = savedJwtSecret;
        if (savedIssuer === undefined) delete process.env.JWT_ISSUER;
        else process.env.JWT_ISSUER = savedIssuer;
        if (savedAudience === undefined) delete process.env.JWT_AUDIENCE;
        else process.env.JWT_AUDIENCE = savedAudience;
    };

    return {
        users,
        projects,
        projectVersions,
        deletedProjects,
        stagedUploads,
        activeSessions,
        createTestUser,
        admin: defaultAdmin,
        client: defaultClient,
        restore
    };
};

export const makeFile = (relativePath, content) => {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), "utf8");
    return {
        relativePath,
        size: buf.length,
        content: buf
    };
};

/**
 * Pure Node.js STORE (method 0) ZIP archive builder for automated integration tests.
 */
export const buildZipBuffer = (entries) => {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
        const nameBuf = Buffer.from(entry.name.replace(/\\/g, "/"), "utf8");
        const dataBuf = Buffer.isBuffer(entry.content)
            ? entry.content
            : Buffer.from(String(entry.content ?? ""), "utf8");
        const crc = zlib.crc32(dataBuf) >>> 0;

        // Local file header (30 bytes)
        const localHeader = Buffer.alloc(30);
        localHeader.writeUInt32LE(0x04034b50, 0); // signature
        localHeader.writeUInt16LE(20, 4);         // version needed
        localHeader.writeUInt16LE(0, 6);          // flags
        localHeader.writeUInt16LE(0, 8);          // compression: STORE
        localHeader.writeUInt16LE(0, 10);         // mod time
        localHeader.writeUInt16LE(0, 12);         // mod date
        localHeader.writeUInt32LE(crc, 14);       // crc32
        localHeader.writeUInt32LE(dataBuf.length, 18); // compressed size
        localHeader.writeUInt32LE(dataBuf.length, 22); // uncompressed size
        localHeader.writeUInt16LE(nameBuf.length, 26); // filename length
        localHeader.writeUInt16LE(0, 28);         // extra length

        localParts.push(localHeader, nameBuf, dataBuf);

        // Central directory header (46 bytes)
        const centralHeader = Buffer.alloc(46);
        centralHeader.writeUInt32LE(0x02014b50, 0); // signature
        centralHeader.writeUInt16LE(20, 4);         // version made by
        centralHeader.writeUInt16LE(20, 6);         // version needed
        centralHeader.writeUInt16LE(0, 8);          // flags
        centralHeader.writeUInt16LE(0, 10);         // compression: STORE
        centralHeader.writeUInt16LE(0, 12);         // mod time
        centralHeader.writeUInt16LE(0, 14);         // mod date
        centralHeader.writeUInt32LE(crc, 16);       // crc32
        centralHeader.writeUInt32LE(dataBuf.length, 20);
        centralHeader.writeUInt32LE(dataBuf.length, 24);
        centralHeader.writeUInt16LE(nameBuf.length, 28);
        centralHeader.writeUInt16LE(0, 30);         // extra len
        centralHeader.writeUInt16LE(0, 32);         // comment len
        centralHeader.writeUInt16LE(0, 34);         // disk number
        centralHeader.writeUInt16LE(0, 36);         // internal attrs
        centralHeader.writeUInt32LE(0, 38);         // external attrs
        centralHeader.writeUInt32LE(offset, 42);    // local header offset

        centralParts.push(centralHeader, nameBuf);
        offset += localHeader.length + nameBuf.length + dataBuf.length;
    }

    const centralDirBuf = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralDirBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralDirBuf, eocd]);
};
