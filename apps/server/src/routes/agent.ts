import { Router } from "express";
import { requireAuth } from "../auth/jwt.js";
import { clearSessionState, getTimeOfDaySuggestions, runGenieTurn } from "../agent/genie.js";
import { detectLlmProvider } from "../agent/llmProviders.js";
import { getUserPreferenceMemory } from "../services/memory.js";
import { viewCart } from "../services/commerce.js";

export const agentRouter = Router();
agentRouter.use(requireAuth);

agentRouter.get("/suggestions", async (req, res) => {
  const timeInfo = getTimeOfDaySuggestions(req.user!.city);
  const memory = await getUserPreferenceMemory(req.user!);
  res.json({
    ...timeInfo,
    preference_memory: memory,
    llm_provider: detectLlmProvider(),
  });
});

agentRouter.post("/reset", async (req, res) => {
  const sessionId = typeof req.body?.session_id === "string" ? req.body.session_id : "default";
  await clearSessionState(req.user!.id, sessionId);
  res.json({ ok: true });
});

// JSON endpoint (great for evals & non-streaming clients)
agentRouter.post("/message", async (req, res) => {
  const message = String(req.body?.message ?? "").trim();
  if (!message) {
    res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "message is required" } });
    return;
  }

  const start = Date.now();
  try {
    const out = await runGenieTurn({
      user: req.user!,
      bearerToken: req.bearerToken!,
      message,
      sessionId: typeof req.body?.session_id === "string" ? req.body.session_id : "default",
      providerOverride: typeof req.body?.provider === "string" ? req.body.provider : undefined,
    });
    const cart = await viewCart(req.user!);
    res.json({
      reply: out.reply,
      tool_traces: out.traces,
      action_kind: out.action_kind,
      provider: out.provider,
      estimated_cost_usd: out.estimated_cost_usd,
      latency_ms: Date.now() - start,
      cart,
    });
  } catch (err) {
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: err instanceof Error ? err.message : String(err) },
    });
  }
});

// G1: SSE streaming endpoint with real-time tool-call trace + token streaming
agentRouter.post("/chat", async (req, res) => {
  const message = String(req.body?.message ?? "").trim();
  if (!message) {
    res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "message is required" } });
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  send("thinking", { status: "Analyzing your request over MCP..." });

  try {
    const out = await runGenieTurn({
      user: req.user!,
      bearerToken: req.bearerToken!,
      message,
      sessionId: typeof req.body?.session_id === "string" ? req.body.session_id : "default",
      providerOverride: typeof req.body?.provider === "string" ? req.body.provider : undefined,
      callbacks: {
        onToolCall: (tool, args) => send("tool_call", { tool, args }),
        onToolResult: (trace) => send("tool_result", trace),
        onCartUpdate: (cart) => send("cart_update", cart),
        onPreview: (preview) => send("preview", preview),
        onOrderPlaced: (order) => send("order_placed", order),
      },
    });

    // Stream reply in small smooth chunks for responsive chat UX
    const chunks = out.reply.match(/.{1,18}(\s|$)|\S+/g) ?? [out.reply];
    for (const chunk of chunks) {
      send("delta", { text: chunk });
      await new Promise((r) => setTimeout(r, 12));
    }

    const cart = await viewCart(req.user!);
    send("cart_update", cart);
    send("done", {
      reply: out.reply,
      tool_traces: out.traces,
      action_kind: out.action_kind,
      provider: out.provider,
      estimated_cost_usd: out.estimated_cost_usd,
    });
  } catch (err) {
    send("error", {
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    res.end();
  }
});
