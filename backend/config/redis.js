import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import Redis from "ioredis";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env"), quiet: true });

let producerConnection = null;
let workerConnection = null;
let heartbeatConnection = null;
let queueEventsConnection = null;
let redisStatus = {
  enabled: false,
  required: false,
  connected: false,
  reconnecting: false,
  ping: null,
  policy: "unverified",
  lastConnectedAt: null,
  lastErrorCode: null
};

const ERROR_LOG_COOLDOWN_MS = 30000;
const RECONNECT_MAX_DELAY_MS = 30000;
const RECONNECT_BASE_DELAY_MS = 500;
const KEEPALIVE_INTERVAL_MS = 15000;

const isTransientRedisError = (error) => {
  const code = String(error?.code || "");
  const message = String(error?.message || "");
  return (
    code === "ECONNRESET" ||
    code === "ETIMEDOUT" ||
    code === "EPIPE" ||
    code === "ECONNREFUSED" ||
    /ECONNRESET|ETIMEDOUT|READONLY|Connection is closed/i.test(message)
  );
};

const computeRetryDelayMs = (attempt) => {
  const exp = Math.min(Math.max(attempt - 1, 0), 6);
  const base = Math.min(RECONNECT_BASE_DELAY_MS * 2 ** exp, RECONNECT_MAX_DELAY_MS);
  const jitter = Math.floor(Math.random() * 1000);
  return Math.min(base + jitter, RECONNECT_MAX_DELAY_MS);
};

const parsePositiveInteger = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const isQueueEnabled = () =>
  String(process.env.QUEUE_ENABLED || "false").trim().toLowerCase() === "true";

const isGoogleOAuthFlagEnabled = () =>
  String(process.env.GOOGLE_AUTH_ENABLED || "false").trim().toLowerCase() === "true";

export const isRedisRequired = () =>
  isQueueEnabled() || isGoogleOAuthFlagEnabled();

const validateRedisUrl = (redisUrl) => {
  if (!redisUrl) {
    return "REDIS_URL is missing";
  }

  let url;
  try {
    url = new URL(redisUrl);
  } catch {
    return "REDIS_URL is not a valid URL";
  }

  if (url.protocol === "redis:") {
    const hostname = (url.hostname || "").toLowerCase();
    const isLocal = hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1";
    if (!isLocal) {
      return "Unencrypted redis:// Redis connections are restricted to local Redis";
    }
  } else if (url.protocol !== "rediss:") {
    return "REDIS_URL must use redis:// or rediss://";
  }

  return null;
};

const createRedisConnection = (role) => {
  const redisUrl = process.env.REDIS_URL;
  const validationError = validateRedisUrl(redisUrl);
  if (validationError) {
    throw new Error(validationError);
  }

  const parsedUrl = new URL(redisUrl);
  const isTls = parsedUrl.protocol === "rediss:";
  const isWorkerRole = role === "worker" || role === "queueEvents";

  let lastErrorLogAt = 0;
  let lastReconnectLogAt = 0;
  let wasDisconnected = false;
  let reconnectAttempt = 0;

  const connection = new Redis(redisUrl, {
    connectTimeout: 10000,
    keepAlive: KEEPALIVE_INTERVAL_MS,
    maxRetriesPerRequest: isWorkerRole ? null : 1,
    enableReadyCheck: true,
    enableOfflineQueue: isWorkerRole,
    tls: isTls ? { rejectUnauthorized: true, minVersion: "TLSv1.2" } : undefined,
    reconnectOnError: (err) => {
      const msg = String(err?.message || "");
      return /READONLY|ECONNRESET|ETIMEDOUT/i.test(msg);
    },
    retryStrategy: (times) => {
      reconnectAttempt = times;
      return computeRetryDelayMs(times);
    }
  });

  connection.on("connect", () => {
    if (role === "producer") {
      redisStatus.reconnecting = false;
    }
  });

  connection.on("ready", () => {
    const nowIso = new Date().toISOString();
    if (role === "producer") {
      redisStatus.connected = true;
      redisStatus.reconnecting = false;
      redisStatus.lastConnectedAt = nowIso;
    }
    if (wasDisconnected) {
      wasDisconnected = false;
      reconnectAttempt = 0;
      console.log(`[Redis] Connection restored (${role})`);
    }
  });

  connection.on("reconnecting", (delayMs) => {
    wasDisconnected = true;
    if (role === "producer") {
      redisStatus.connected = false;
      redisStatus.reconnecting = true;
    }
    const now = Date.now();
    if (now - lastReconnectLogAt >= ERROR_LOG_COOLDOWN_MS) {
      lastReconnectLogAt = now;
      console.warn(
        `[Redis] Reconnecting (${role}, attempt ${reconnectAttempt || 1}, next in ${delayMs}ms)`
      );
    }
  });

  connection.on("close", () => {
    if (role === "producer") {
      redisStatus.connected = false;
    }
  });

  connection.on("end", () => {
    if (role === "producer") {
      redisStatus.connected = false;
      redisStatus.reconnecting = false;
    }
  });

  connection.on("error", (error) => {
    const code = error?.code || (isTransientRedisError(error) ? "ECONNRESET" : "REDIS_ERROR");
    if (role === "producer") {
      redisStatus.lastErrorCode = String(code).slice(0, 64);
    }
    const now = Date.now();
    if (now - lastErrorLogAt >= ERROR_LOG_COOLDOWN_MS) {
      lastErrorLogAt = now;
      console.warn(
        `[Redis] Connection interrupted (${role}, code=${code})`
      );
    }
  });

  return connection;
};

export const getRedisProducerConnection = () => {
  if (!producerConnection) {
    producerConnection = createRedisConnection("producer");
  }
  return producerConnection;
};

export const getRedisWorkerConnection = () => {
  if (!workerConnection) {
    workerConnection = createRedisConnection("worker");
  }
  return workerConnection;
};

export const getRedisHeartbeatConnection = () => {
  if (!heartbeatConnection) {
    heartbeatConnection = createRedisConnection("heartbeat");
  }
  return heartbeatConnection;
};

export const getRedisQueueEventsConnection = () => {
  if (!queueEventsConnection) {
    queueEventsConnection = createRedisConnection("queueEvents");
  }
  return queueEventsConnection;
};

export const pingRedis = async (connection, timeoutMs = 10000) => {
  let timeout;
  try {
    const pingPromise = connection.ping();
    const result = await Promise.race([
      pingPromise,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Redis PING timed out")), timeoutMs);
      })
    ]);
    return result;
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
};

const closeRedisConnection = async (connection, timeoutMs = 3000) => {
  let timeout;
  try {
    await Promise.race([
      connection.quit(),
      new Promise((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error("Redis connection cleanup timed out")),
          timeoutMs
        );
      })
    ]);
  } catch (error) {
    connection.disconnect();
    throw error;
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
};

export const verifyNoEvictionPolicy = async (connection) => {
  try {
    const result = await connection.call("CONFIG", "GET", "maxmemory-policy");
    const policy = Array.isArray(result) ? result[1] : null;
    redisStatus.policy = policy || "unverified";
    return policy || null;
  } catch {
    redisStatus.policy = "unverified";
    return null;
  }
};

export const initializeRedis = async () => {
  const queueEnabled = isQueueEnabled();
  const required = isRedisRequired();

  redisStatus = {
    enabled: queueEnabled,
    required,
    connected: false,
    ping: null,
    policy: "unverified"
  };

  if (!required) {
    return redisStatus;
  }

  console.log("[INFO] Connecting to Redis...");
  try {
    const connection = getRedisProducerConnection();
    if (connection.status !== "ready") {
      await Promise.race([
        new Promise((resolve, reject) => {
          connection.once("ready", resolve);
          connection.once("end", () => reject(new Error("Redis connection closed")));
        }),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Redis connection timed out")), 10000)
        )
      ]);
    }

    const ping = await pingRedis(connection);
    if (ping !== "PONG") {
      throw new Error("Redis PING did not return PONG");
    }

    redisStatus.connected = true;
    redisStatus.ping = ping;
    await verifyNoEvictionPolicy(connection);

    console.log("[SUCCESS] Redis connected successfully");
    console.log("[SUCCESS] Redis PING response: PONG");
  } catch (error) {
    redisStatus.connected = false;
    console.error("[ERROR] Redis connection unavailable");
  }

  return redisStatus;
};

export const getRedisStatus = () => ({
  ...redisStatus,
  enabled: isQueueEnabled(),
  required: isRedisRequired()
});

export const closeRedisConnections = async () => {
  const connections = [
    producerConnection,
    workerConnection,
    heartbeatConnection,
    queueEventsConnection
  ].filter(Boolean);
  producerConnection = null;
  workerConnection = null;
  heartbeatConnection = null;
  queueEventsConnection = null;
  redisStatus.connected = false;
  const results = await Promise.allSettled(
    connections.map((connection) => closeRedisConnection(connection))
  );
  const failed = results.filter((result) => result.status === "rejected");
  if (failed.length > 0) {
    throw new AggregateError(
      failed.map((result) => result.reason),
      "One or more Redis connections failed to close"
    );
  }
};

export const getQueueSettings = () => ({
  prefix: String(process.env.QUEUE_PREFIX || "deploymind").trim() || "deploymind",
  concurrency: parsePositiveInteger(process.env.QUEUE_WORKER_CONCURRENCY, 1),
  maxAttempts: parsePositiveInteger(process.env.QUEUE_MAX_ATTEMPTS, 3),
  backoffMs: parsePositiveInteger(process.env.QUEUE_BACKOFF_MS, 5000)
});
