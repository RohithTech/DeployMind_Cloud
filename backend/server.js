import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import express from "express";
import mongoose from "mongoose";
import cookieParser from "cookie-parser";
import cors from "cors";

import authRoutes from "./routes/auth.routes.js";
import githubRoutes from "./routes/github.routes.js";
import projectRoutes from "./routes/project.routes.js";
import cloudflareRoutes from "./routes/cloudflare.routes.js";
import renderRoutes from "./routes/render.routes.js";
import geminiRoutes from "./routes/gemini.routes.js";
import groqRoutes from "./routes/groq.routes.js";
import ruleBasedRoutes from "./routes/ruleBased.routes.js";
import { ensureTempDirectories } from "./utils/cleanup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });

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

// Authentication & Authorization routes
// Project, GitHub, Render, Cloudflare, analysis, and AI routes are protected with authenticateUser (+ ownership/role checks).
// Provider diagnostic /test endpoints require admin role.
app.use("/api/auth", authRoutes);

// GitHub, Project & Deployment routes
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

    // MongoDB connection
    await connectDB();
    
    app.listen(PORT, "127.0.0.1", () => {
      console.log(`DeployMind server running on port ${PORT}`);
    });
  } catch (err) {
    console.error("Failed to initialize temporary directories:", err.message);
    process.exit(1);
  }
};

const isMainModule =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  startServer();
}

export default app;
