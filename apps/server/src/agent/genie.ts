import type { UserProfile } from "@twiggy/shared";
import { logger } from "../infra/logger.js";
import { getRedis } from "../infra/redis.js";
import { detectLlmProvider, runOpenAiCompatibleAgent } from "./llmProviders.js";
import {
  runLocalAgent,
  type AgentRunCallbacks,
  type AgentRunOutput,
  type SessionState,
} from "./localAgent.js";
import { GenieMcpClient } from "./mcpClient.js";

const SESSION_PREFIX = "genie_session:";
const SESSION_TTL_SECONDS = 3600 * 6;

export async function loadSessionState(userId: string, sessionId: string): Promise<SessionState> {
  const raw = await getRedis().get(`${SESSION_PREFIX}${userId}:${sessionId}`);
  if (!raw) return { messages: [] };
  try {
    return JSON.parse(raw) as SessionState;
  } catch {
    return { messages: [] };
  }
}

export async function saveSessionState(
  userId: string,
  sessionId: string,
  state: SessionState
): Promise<void> {
  await getRedis().set(
    `${SESSION_PREFIX}${userId}:${sessionId}`,
    JSON.stringify(state),
    SESSION_TTL_SECONDS
  );
}

export async function clearSessionState(userId: string, sessionId: string): Promise<void> {
  await getRedis().del(`${SESSION_PREFIX}${userId}:${sessionId}`);
}

export interface RunGenieOptions {
  user: UserProfile;
  bearerToken: string;
  message: string;
  sessionId?: string;
  providerOverride?: string;
  mcpUrl?: string;
  callbacks?: AgentRunCallbacks;
}

export async function runGenieTurn(opts: RunGenieOptions): Promise<AgentRunOutput> {
  const sessionId = opts.sessionId ?? "default";
  const state = await loadSessionState(opts.user.id, sessionId);
  const mcp = new GenieMcpClient(opts.bearerToken, opts.mcpUrl);
  const provider = detectLlmProvider(opts.providerOverride);

  try {
    let output: AgentRunOutput;
    if (provider !== "local") {
      try {
        output = await runOpenAiCompatibleAgent(
          provider,
          opts.user,
          opts.message,
          state,
          mcp,
          opts.callbacks
        );
      } catch (err) {
        logger.warn("Live LLM provider failed; falling back to local MCP agent", {
          provider,
          error: err instanceof Error ? err.message : String(err),
        });
        output = await runLocalAgent(opts.user, opts.message, state, mcp, opts.callbacks);
      }
    } else {
      output = await runLocalAgent(opts.user, opts.message, state, mcp, opts.callbacks);
    }

    await saveSessionState(opts.user.id, sessionId, output.state);
    return output;
  } finally {
    await mcp.close();
  }
}

export function getTimeOfDaySuggestions(city: string) {
  // Compute IST hour (UTC + 5:30)
  const now = new Date();
  const istMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;
  const istHour = Math.floor(istMinutes / 60);

  if (istHour >= 6 && istHour < 11) {
    return {
      period: "breakfast",
      greeting: "Good morning",
      subtitle: `Fresh South Indian & light bites in ${city}`,
      suggestions: [
        "Masala dosa under ₹300 in 25 min",
        "Light Jain breakfast",
        "Idli sambar, not spicy",
        "Show my usual",
      ],
    };
  }
  if (istHour >= 11 && istHour < 16) {
    return {
      period: "lunch",
      greeting: "Lunchtime cravings",
      subtitle: `Fast weekday lunches arriving hot in ${city}`,
      suggestions: [
        "Spicy veg meal under ₹300 in 30 min",
        "Light Jain lunch",
        "Chicken biryani for two",
        "Healthy lunch bowl",
      ],
    };
  }
  if (istHour >= 16 && istHour < 19) {
    return {
      period: "snacks",
      greeting: "Chai-time snacks",
      subtitle: `Street food & sweet treats in ${city}`,
      suggestions: [
        "Street food under ₹250",
        "A dessert under ₹150",
        "Kuch spicy veg dikhao under 300",
        "Show my usual",
      ],
    };
  }
  return {
    period: "dinner",
    greeting: "Dinner is served",
    subtitle: `Warm dinners & late-night comfort in ${city}`,
    suggestions: [
      "Spicy veg dinner under ₹350",
      "Biryani for two",
      "A dessert under ₹150",
      "Kuch light jain dinner chahiye",
    ],
  };
}
