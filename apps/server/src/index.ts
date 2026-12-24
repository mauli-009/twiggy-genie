import { createApp } from "./app.js";
import { config } from "./config.js";
import { initDatabase } from "./db/index.js";
import { initEventBus } from "./infra/kafka.js";
import { logger } from "./infra/logger.js";
import { initRedis } from "./infra/redis.js";
import { startOrderSimulator, stopOrderSimulator } from "./services/simulator.js";

async function bootstrap() {
  const db = await initDatabase();
  const redis = await initRedis();
  const bus = await initEventBus();
  await startOrderSimulator();

  const app = createApp();
  const server = app.listen(config.port, () => {
    logger.info("Twiggy Genie server ready", {
      url: `http://localhost:${config.port}`,
      mcp_endpoint: `http://localhost:${config.port}/mcp`,
      eval_token_endpoint: `http://localhost:${config.port}/api/eval/token`,
      infra: {
        database: db.mode,
        redis: redis.mode,
        kafka: bus.mode,
      },
    });
  });

  const shutdown = async () => {
    logger.info("Shutting down gracefully...");
    stopOrderSimulator();
    server.close();
    await Promise.all([db.close(), redis.close(), bus.close()]);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

bootstrap().catch((err) => {
  logger.error("Fatal startup error", {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
