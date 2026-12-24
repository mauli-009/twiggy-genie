import { Router } from "express";
import { detectLlmProvider } from "../agent/llmProviders.js";
import { getDb } from "../db/index.js";
import { getEventBus } from "../infra/kafka.js";
import { metrics } from "../infra/logger.js";
import { getRedis } from "../infra/redis.js";

export const healthRouter = Router();

healthRouter.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "twiggy-genie-server",
    timestamp: new Date().toISOString(),
    infra: {
      database: getDb().mode,
      redis: getRedis().mode,
      kafka: getEventBus().mode,
      llm_provider: detectLlmProvider(),
    },
    mcp_endpoint: "/mcp",
  });
});

healthRouter.get("/metrics", (_req, res) => {
  res.json({
    ...metrics.snapshot(),
    recent_events: getEventBus().getRecentEvents(20),
  });
});
