import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import mongoose from "mongoose";
import cookieParser from "cookie-parser";
import cors from "cors";

import authRoutes from "./routes/auth.routes.js";
import githubRoutes from "./routes/github.routes.js";
import projectRoutes from "./routes/project.routes.js";
import cloudflareRoutes from "./routes/cloudflare.routes.js";
import renderRoutes from "./routes/render.routes.js";
import deploymentRoutes from "./routes/deployment.routes.js";
import geminiRoutes from "./routes/gemini.routes.js";
import groqRoutes from "./routes/groq.routes.js";
import ruleBasedRoutes from "./routes/ruleBased.routes.js";
import { ensureTempDirectories } from "./utils/cleanup.js";
import {
    cleanupExpiredStagedUploads,
    cleanupOrphanedStagedDirectories
} from "./services/stagedUpload.service.js";
import { recoverStagedOperations } from "./services/stagedRecovery.service.js";
import {
  initializeRedis,
  getRedisStatus,
  getRedisProducerConnection,
  pingRedis,
  closeRedisConnections
} from "./config/redis.js";
import { validateGoogleOAuthStartupConfig } from "./config/googleOAuth.js";
import {
  createDiagnosticQueue,
  closeDiagnosticQueue,
  DIAGNOSTIC_WORKER_HEARTBEAT_KEY
} from "./queues/test.queue.js";
import {
  closeProjectProcessingQueue,
  createProjectProcessingQueue,
  getProjectProcessingQueueCounts,
  PROJECT_PROCESSING_QUEUE_NAME,
  PRODUCTION_WORKER_HEARTBEAT_KEY
} from "./queues/analysis.queue.js";
import {
  closeDeploymentQueue,
  getDeploymentQueue,
  getDeploymentQueueCounts,
  DEPLOYMENT_QUEUE_NAME,
  DEPLOYMENT_WORKER_HEARTBEAT_KEY
} from "./queues/deployment.queue.js";
import { getProviderExecutionStatus } from "./services/deploymentProviderAdapter.js";
import { registerDeploymentAdapters } from "./services/providers/index.js";
import { authenticateUser } from "./middleware/auth.middleware.js";
import { authorizeRoles } from "./middleware/role.middleware.js";

registerDeploymentAdapters();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();

const parseTrustedCorsOrigins = () => {
  const raw = [
    process.env.CLIENT_URL,
    process.env.ADMIN_URL,
    ...(process.env.TRUSTED_ORIGINS ? process.env.TRUSTED_ORIGINS.split(",") : []),
  ];
  return raw
    .filter((v) => typeof v === "string" && v.trim())
    .map((v) => {
      try {
        return new URL(v.trim()).origin;
      } catch {
        return v.trim().replace(/\/+$/, "");
      }
    });
};

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        return callback(null, true);
      }
      if (parseTrustedCorsOrigins().includes(origin)) {
        return callback(null, true);
      }
      if (
        process.env.NODE_ENV !== "production" &&
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
      ) {
        return callback(null, true);
      }
      const corsErr = new Error("Origin not allowed by CORS");
      corsErr.status = 403;
      corsErr.code = "CORS_NOT_ALLOWED";
      return callback(corsErr);
    },
    credentials: true,
  })
);
app.use(express.json());
app.use(cookieParser());

// Basic route
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "DeployMind Backend is Running",
  });
});

// production, I recommend restoring: authorizeRoles("admin")
app.get(
  "/api/health/queue",
  authenticateUser,
  authorizeRoles("admin", "client"),
  async (req, res) => {
    const status = getRedisStatus();
    if (!status.enabled) {
      return res.status(200).json({
        success: true,
        queueEnabled: false,
        redisConnected: false,
        redisPing: null,
        queueReady: false,
        workerAvailable: false,
        status: "disabled"
      });
    }

    if (!status.connected) {
      return res.status(503).json({
        success: false,
        queueEnabled: true,
        redisConnected: false,
        redisPing: null,
        queueReady: false,
        workerAvailable: false,
        status: "unavailable"
      });
    }

    try {
      const connection = getRedisProducerConnection();
      const ping = await pingRedis(connection, 3000);
      const [diagnosticHeartbeat, productionHeartbeat, deploymentHeartbeat] = await Promise.all([
        connection.get(DIAGNOSTIC_WORKER_HEARTBEAT_KEY),
        connection.get(PRODUCTION_WORKER_HEARTBEAT_KEY),
        connection.get(DEPLOYMENT_WORKER_HEARTBEAT_KEY)
      ]);
      let queueReady = false;
      try {
        const queue = createDiagnosticQueue();
        await queue.waitUntilReady();
        queueReady = true;
      } catch {
        queueReady = false;
      }

      const workerAvailable = Boolean(productionHeartbeat);
      const diagnosticWorkerAvailable = Boolean(diagnosticHeartbeat);
      const deploymentWorkerAvailable = Boolean(deploymentHeartbeat);
      const providerExecution = getProviderExecutionStatus();
      let projectQueueCounts = null;
      let paused = false;
      try {
        projectQueueCounts = await getProjectProcessingQueueCounts();
        const projectQueue = createProjectProcessingQueue();
        paused = await projectQueue.isPaused();
      } catch {
        projectQueueCounts = null;
      }
      let deploymentQueueCounts = null;
      let deploymentQueuePaused = false;
      try {
        deploymentQueueCounts = await getDeploymentQueueCounts();
        const deploymentQueueInstance = getDeploymentQueue();
        deploymentQueuePaused = await deploymentQueueInstance.isPaused();
      } catch {
        deploymentQueueCounts = null;
      }
      const hasAnalysisWaitingWithoutWorker =
        (projectQueueCounts?.waiting || 0) > 0 && !workerAvailable;
      const hasDeploymentWaitingWithoutWorker =
        (deploymentQueueCounts?.waiting || 0) > 0 && !deploymentWorkerAvailable;
      const healthy =
        ping === "PONG" &&
        queueReady &&
        !hasAnalysisWaitingWithoutWorker &&
        !hasDeploymentWaitingWithoutWorker &&
        deploymentWorkerAvailable &&
        workerAvailable &&
        providerExecution.anyReady;

      let healthStatus = "healthy";
      if (ping !== "PONG" || !queueReady) {
        healthStatus = "unavailable";
      } else if (!workerAvailable && !deploymentWorkerAvailable) {
        healthStatus = "degraded_no_workers";
      } else if (!workerAvailable) {
        healthStatus = "degraded_no_analysis_worker";
      } else if (!deploymentWorkerAvailable) {
        healthStatus = "degraded_no_deployment_worker";
      } else if (!providerExecution.anyReady) {
        healthStatus = "degraded_no_provider_adapters";
      }

      return res.status(ping === "PONG" && queueReady ? (healthy ? 200 : 503) : 503).json({
        success: healthy,
        queueEnabled: true,
        redisConnected: ping === "PONG",
        redisPing: ping,
        redisReconnecting: Boolean(status.reconnecting),
        lastConnectedAt: status.lastConnectedAt || null,
        lastErrorCode: status.lastErrorCode || null,
        queueReady,
        workerAvailable,
        analysisWorkerAvailable: workerAvailable,
        diagnosticWorkerAvailable,
        deploymentWorkerAvailable,
        projectProcessingQueue: {
          name: PROJECT_PROCESSING_QUEUE_NAME,
          paused,
          workerAvailable,
          counts: projectQueueCounts
        },
        deploymentQueue: {
          name: DEPLOYMENT_QUEUE_NAME,
          paused: deploymentQueuePaused,
          workerAvailable: deploymentWorkerAvailable,
          providerExecutionReady: providerExecution.anyReady,
          providers: {
            render: providerExecution.render,
            cloudflare: providerExecution.cloudflare
          },
          counts: deploymentQueueCounts
        },
        status: healthStatus
      });
    } catch {
      return res.status(503).json({
        success: false,
        queueEnabled: true,
        redisConnected: false,
        redisPing: null,
        queueReady: false,
        workerAvailable: false,
        status: "unavailable"
      });
    }
  }
);

// Authentication & Authorization routes
// Project, GitHub, Render, Cloudflare, analysis, and AI routes are protected with authenticateUser (+ ownership/role checks).
// Provider diagnostic /test endpoints require admin role.
app.use("/api/auth", authRoutes);

// GitHub, Project & Deployment routes
app.use("/api/deployments", deploymentRoutes);
app.use("/api/projects/cloudflare", cloudflareRoutes);
app.use("/api/projects/render", renderRoutes);
app.use("/api/projects", projectRoutes);

app.use("/api/github", githubRoutes);

app.use("/api/rulebased", ruleBasedRoutes);
app.use("/api/gemini", geminiRoutes);
app.use("/api/groq", groqRoutes);

// Handle invalid JSON payloads and unexpected errors cleanly
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({
      success: false,
      code: "INVALID_JSON",
      message: "Invalid JSON request body",
    });
  }

  if (err && err.code === "CORS_NOT_ALLOWED") {
    return res.status(403).json({
      success: false,
      code: "CORS_NOT_ALLOWED",
      message: "Origin not allowed by CORS",
    });
  }

  return res.status(err.status || 500).json({
    success: false,
    code: "INTERNAL_ERROR",
    message: "Internal server error",
  });
});

app.use((req, res) => {
  res.status(404).json({
    success: false,
    code: "ROUTE_NOT_FOUND",
    message: "Endpoint not found",
  });
});

const connectDB = async () => {
  try {
    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI is missing in .env");
    }

    console.log("[INFO] Connecting to MongoDB...");

    const conn = await mongoose.connect(process.env.MONGODB_URI, {
      serverSelectionTimeoutMS: 10000,
    });

    await conn.connection.db.admin().ping();

    console.log("[SUCCESS] MongoDB connected successfully");
    console.log("[INFO] Database:", conn.connection.name);
    console.log("[INFO] Host:", conn.connection.host);
    console.log("[INFO] Connection State:", conn.connection.readyState);
  } catch (error) {
    console.error("[ERROR] MongoDB connection failed:", error.name);
    throw error;
  }
};

const PORT = process.env.PORT || 5000;
let activeServer = null;
let stagedCleanupTimer = null;
let shuttingDown = false;

export const startServer = async () => {
  if (
    !process.env.GITHUB_TOKEN ||
    !process.env.GITHUB_TOKEN.trim() ||
    !process.env.GITHUB_ORG ||
    !process.env.GITHUB_ORG.trim()
  ) {
    console.error("Missing GitHub environment variables");
    process.exit(1);
  }

  try {
    await ensureTempDirectories();

    // Validate optional Google OAuth configuration only when GOOGLE_AUTH_ENABLED=true
    const googleOAuthStatus = validateGoogleOAuthStartupConfig();
    if (googleOAuthStatus.enabled) {
      console.log("[INFO] Google OAuth configuration validated");
    }

    // MongoDB connection
    await connectDB();

    // Redis infrastructure (initialized when either queues or Google OAuth require it)
    const redisStatus = await initializeRedis();
    if (redisStatus.required && redisStatus.connected) {
      if (
        redisStatus.policy !== "unverified" &&
        redisStatus.policy !== "noeviction"
      ) {
        console.warn(
          "[WARN] Redis maxmemory-policy is not noeviction"
        );
      }
      if (redisStatus.enabled) {
        try {
          const diagnosticQueue = createDiagnosticQueue();
          await diagnosticQueue.waitUntilReady();
          console.log("[SUCCESS] BullMQ initialized successfully");
        } catch {
          console.error("[ERROR] BullMQ diagnostic queue unavailable");
        }
      }
    }

    await cleanupExpiredStagedUploads();
    await cleanupOrphanedStagedDirectories();
    const stagedCleanupMinutes = Number(process.env.STAGED_UPLOAD_CLEANUP_INTERVAL_MINUTES);
    const stagedCleanupMs =
        Number.isFinite(stagedCleanupMinutes) && stagedCleanupMinutes > 0
            ? stagedCleanupMinutes * 60 * 1000
            : 5 * 60 * 1000;
    stagedCleanupTimer = setInterval(() => {
        Promise.all([
            cleanupExpiredStagedUploads(),
            cleanupOrphanedStagedDirectories(),
            recoverStagedOperations()
        ]).catch((error) => {
            console.warn(
                "[StagedUploadCleanup]",
                error?.message || "Temporary staging cleanup failed."
            );
        });
    }, stagedCleanupMs);
    stagedCleanupTimer.unref();
    
    activeServer = app.listen(PORT, "127.0.0.1", () => {
      console.log(`[INFO] DeployMind server running on port ${PORT}`);
    });
    activeServer.requestTimeout = 10 * 60 * 1000;
    activeServer.headersTimeout = 11 * 60 * 1000;
    activeServer.keepAliveTimeout = 65 * 1000;
  } catch (err) {
    console.error("Failed to initialize temporary directories:", err.message);
    process.exit(1);
  }
};

export const shutdownServer = async (signal = "shutdown") => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  if (stagedCleanupTimer) {
    clearInterval(stagedCleanupTimer);
  }
  await closeDeploymentQueue();
  await closeProjectProcessingQueue();
  await closeDiagnosticQueue();
  await closeRedisConnections();
  if (activeServer) {
    await new Promise((resolve) => activeServer.close(resolve));
  }
  await mongoose.disconnect().catch(() => {});
  console.log(`[INFO] DeployMind shutdown complete (${signal})`);
};

const isMainModule =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  startServer();
  process.once("SIGINT", () => shutdownServer("SIGINT").then(() => process.exit(0)));
  process.once("SIGTERM", () => shutdownServer("SIGTERM").then(() => process.exit(0)));
}

export default app;
