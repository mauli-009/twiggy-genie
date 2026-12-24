type LogLevel = "info" | "warn" | "error" | "debug";

function emit(level: LogLevel, msg: string, meta?: Record<string, unknown>) {
  const line = {
    ts: new Date().toISOString(),
    level,
    service: "twiggy-genie",
    msg,
    ...(meta ?? {}),
  };
  const out = JSON.stringify(line);
  if (level === "error") console.error(out);
  else if (level === "warn") console.warn(out);
  else if (process.env.LOG_LEVEL !== "silent") console.log(out);
}

export const logger = {
  info: (msg: string, meta?: Record<string, unknown>) => emit("info", msg, meta),
  warn: (msg: string, meta?: Record<string, unknown>) => emit("warn", msg, meta),
  error: (msg: string, meta?: Record<string, unknown>) => emit("error", msg, meta),
  debug: (msg: string, meta?: Record<string, unknown>) => {
    if (process.env.DEBUG) emit("debug", msg, meta);
  },
};

export const metrics = {
  requestsTotal: 0,
  mcpToolCallsTotal: 0,
  mcpToolCallsByName: new Map<string, number>(),
  guardrailBlocksTotal: 0,
  guardrailBlocksByCode: new Map<string, number>(),
  injectionsNeutralizedTotal: 0,
  ordersPlacedTotal: 0,
  ordersCancelledTotal: 0,
  cacheHits: 0,
  cacheMisses: 0,
  kafkaEventsPublished: 0,
  kafkaEventsConsumed: 0,
  confirmationTokensIssued: 0,
  confirmationTokensConsumed: 0,
  incTool(name: string) {
    this.mcpToolCallsTotal += 1;
    this.mcpToolCallsByName.set(name, (this.mcpToolCallsByName.get(name) ?? 0) + 1);
  },
  incGuardrail(code: string) {
    this.guardrailBlocksTotal += 1;
    this.guardrailBlocksByCode.set(code, (this.guardrailBlocksByCode.get(code) ?? 0) + 1);
  },
  snapshot() {
    return {
      requests_total: this.requestsTotal,
      mcp_tool_calls_total: this.mcpToolCallsTotal,
      mcp_tool_calls_by_name: Object.fromEntries(this.mcpToolCallsByName),
      guardrail_blocks_total: this.guardrailBlocksTotal,
      guardrail_blocks_by_code: Object.fromEntries(this.guardrailBlocksByCode),
      injections_neutralized_total: this.injectionsNeutralizedTotal,
      orders_placed_total: this.ordersPlacedTotal,
      orders_cancelled_total: this.ordersCancelledTotal,
      cache_hits: this.cacheHits,
      cache_misses: this.cacheMisses,
      kafka_events_published: this.kafkaEventsPublished,
      kafka_events_consumed: this.kafkaEventsConsumed,
      confirmation_tokens_issued: this.confirmationTokensIssued,
      confirmation_tokens_consumed: this.confirmationTokensConsumed,
    };
  },
};
