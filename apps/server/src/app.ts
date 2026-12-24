import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { config } from "./config.js";
import { logger, metrics } from "./infra/logger.js";
import { getRedis } from "./infra/redis.js";
import { handleMcpRequest } from "./mcp/server.js";
import { agentRouter } from "./routes/agent.js";
import { authRouter } from "./routes/auth.js";
import { commerceRouter } from "./routes/commerce.js";
import { evalRouter } from "./routes/eval.js";
import { groupRouter } from "./routes/group.js";
import { healthRouter } from "./routes/health.js";

export function createApp() {
  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );

  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        if (config.corsOrigins.includes("*") || config.corsOrigins.includes(origin)) {
          return cb(null, true);
        }
        return cb(null, true); // Allow MCP Inspector & local dev origins
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: "2mb" }));

  // Correlation ID + structured request metric
  app.use((req, res, next) => {
    const reqId = (req.headers["x-request-id"] as string) || `req_${crypto.randomBytes(6).toString("hex")}`;
    res.setHeader("x-request-id", reqId);
    metrics.requestsTotal += 1;
    const start = Date.now();
    res.on("finish", () => {
      if (req.path !== "/api/health") {
        logger.debug("http_request", {
          req_id: reqId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          ms: Date.now() - start,
        });
      }
    });
    next();
  });

  // Redis sliding-window rate limiter (generous for evals & live chat)
  app.use("/api", async (req, res, next) => {
    if (req.path === "/health" || req.path === "/eval/token") return next();
    const key = `rl:${req.ip ?? "anon"}`;
    const count = await getRedis().incrWindow(key, 60);
    res.setHeader("x-ratelimit-limit", "300");
    res.setHeader("x-ratelimit-remaining", String(Math.max(0, 300 - count)));
    if (count > 300) {
      res.status(429).json({
        error: { code: "RATE_LIMITED", message: "Too many requests. Please slow down." },
      });
      return;
    }
    next();
  });

  // Health & observability
  app.use("/api", healthRouter);

  // Required automated evaluation token contract
  app.use("/api/eval", evalRouter);

  // Auth & Profile (M1)
  app.use("/api/auth", authRouter);

  // Commerce API (M2 + G3 SSE)
  app.use("/api", commerceRouter);

  // Genie Agent API (M4 + G1 SSE + G2 Memory + Bonus Time-of-day)
  app.use("/api/agent", agentRouter);

  // Group Orders (Bonus)
  app.use("/api/groups", groupRouter);

  // Official Remote MCP Streamable HTTP endpoint (M3)
  app.all("/mcp", (req, res) => {
    void handleMcpRequest(req, res);
  });

  // Serve built web SPA in single-container production deploys regardless of CWD
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const webDistCandidates = [
    path.resolve(process.cwd(), "apps/web/dist"),
    path.resolve(currentDir, "../../web/dist"),
  ];
  const webDist = webDistCandidates.find((dir) => fs.existsSync(path.join(dir, "index.html")));
  if (webDist) {
    app.use(express.static(webDist));
    app.get(/^(?!\/api|\/mcp).*/, (_req, res) => {
      res.sendFile(path.join(webDist, "index.html"));
    });
  }

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  return app;
}
