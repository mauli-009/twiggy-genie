import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load root .env if present
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });
dotenv.config();

export const config = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? "development",
  publicApiUrl: process.env.PUBLIC_API_URL ?? `http://localhost:${process.env.PORT ?? 4000}`,
  corsOrigins: (process.env.CORS_ORIGIN ?? "http://localhost:5173,http://localhost:4000")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  jwtSecret: process.env.JWT_SECRET ?? "twiggy-genie-dev-secret-change-in-production-2026",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "7d",
  databaseUrl: process.env.DATABASE_URL?.trim() || "",
  redisUrl: process.env.REDIS_URL?.trim() || "",
  kafkaBrokers: (process.env.KAFKA_BROKERS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  kafkaClientId: process.env.KAFKA_CLIENT_ID ?? "twiggy-genie",
  simulatorEnabled: (process.env.SIMULATOR_ENABLED ?? "true").toLowerCase() !== "false",
  simulatorStepMs: Number(process.env.SIMULATOR_STEP_MS ?? 4000),
  confirmationTtlSeconds: Number(process.env.CONFIRMATION_TTL_SECONDS ?? 300),
  highValueThresholdInr: Number(process.env.HIGH_VALUE_THRESHOLD_INR ?? 2000),
  llmProvider: (process.env.LLM_PROVIDER ?? "").trim().toLowerCase(),
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || "",
  geminiModel: process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash",
  groqApiKey: process.env.GROQ_API_KEY?.trim() || "",
  groqModel: process.env.GROQ_MODEL?.trim() || "llama-3.3-70b-versatile",
  openaiApiKey: process.env.OPENAI_API_KEY?.trim() || "",
  openaiModel: process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
  openrouterApiKey: process.env.OPENROUTER_API_KEY?.trim() || "",
  openrouterModel: process.env.OPENROUTER_MODEL?.trim() || "google/gemini-2.5-flash",
  datasetDir:
    process.env.DATASET_DIR?.trim() ||
    path.resolve(process.cwd(), "dataset/twiggy_genie_v1"),
  rootDatasetFallback: path.resolve(__dirname, "../../../../dataset/twiggy_genie_v1"),
};
