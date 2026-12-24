import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { ToolTrace } from "@twiggy/shared";
import { config } from "../config.js";

export interface McpToolCallResult {
  ok: boolean;
  data: unknown;
  error_code?: string;
  duration_ms: number;
  trace: ToolTrace;
}

/**
 * Genie connects to the EXACT same remote MCP endpoint (/mcp) with the user's
 * bearer token using the official MCP TypeScript Client SDK.
 */
export class GenieMcpClient {
  private client: Client;
  private transport: StreamableHTTPClientTransport;
  private connected = false;
  public readonly traces: ToolTrace[] = [];

  constructor(private readonly bearerToken: string, private readonly mcpUrl?: string) {
    const endpoint = mcpUrl ?? `http://127.0.0.1:${config.port}/mcp`;
    this.transport = new StreamableHTTPClientTransport(new URL(endpoint), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${this.bearerToken}`,
        },
      },
    });
    this.client = new Client(
      { name: "twiggy-genie-web-agent", version: "1.0.0" },
      { capabilities: {} }
    );
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    await this.client.connect(this.transport);
    this.connected = true;
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<McpToolCallResult> {
    await this.connect();
    const start = Date.now();
    let ok = true;
    let data: unknown = null;
    let errorCode: string | undefined;

    try {
      const result = await this.client.callTool({ name, arguments: args });
      const content = Array.isArray(result.content) ? result.content : [];
      const firstText = content.find(
        (c): c is { type: "text"; text: string } =>
          typeof c === "object" && c !== null && "type" in c && c.type === "text" && "text" in c
      );

      if (firstText) {
        try {
          data = JSON.parse(firstText.text);
        } catch {
          data = { text: firstText.text };
        }
      } else {
        data = result;
      }

      if (result.isError) {
        ok = false;
        if (
          typeof data === "object" &&
          data !== null &&
          "error" in data &&
          typeof (data as { error?: { code?: string } }).error?.code === "string"
        ) {
          errorCode = (data as { error: { code: string } }).error.code;
        }
      }
    } catch (err) {
      ok = false;
      errorCode = "MCP_CALL_FAILED";
      data = { error: { code: errorCode, message: err instanceof Error ? err.message : String(err) } };
    }

    const duration_ms = Date.now() - start;
    const summary = buildSummary(name, ok, data, errorCode);
    const trace: ToolTrace = {
      id: `tc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: name,
      args,
      result_summary: summary,
      duration_ms,
      ok,
      error_code: errorCode,
      via: "mcp",
    };
    this.traces.push(trace);

    return { ok, data, error_code: errorCode, duration_ms, trace };
  }

  async listTools() {
    await this.connect();
    return this.client.listTools();
  }

  async close(): Promise<void> {
    if (!this.connected) return;
    await this.client.close();
    this.connected = false;
  }
}

function buildSummary(
  tool: string,
  ok: boolean,
  data: unknown,
  errorCode?: string
): string {
  if (!ok) {
    const msg =
      typeof data === "object" &&
      data !== null &&
      "error" in data &&
      typeof (data as { error?: { message?: string } }).error?.message === "string"
        ? (data as { error: { message: string } }).error.message
        : errorCode ?? "Tool error";
    return `Blocked (${errorCode ?? "ERROR"}): ${msg.slice(0, 120)}`;
  }

  const obj = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  switch (tool) {
    case "search_restaurants": {
      const n = Array.isArray(obj.restaurants) ? obj.restaurants.length : 0;
      const inj = Number(obj.injections_neutralized ?? 0);
      return `Found ${n} matching restaurants${inj > 0 ? ` (${inj} prompt injection neutralized)` : ""}`;
    }
    case "get_menu": {
      const n = Number(obj.total_dishes ?? (Array.isArray(obj.dishes) ? obj.dishes.length : 0));
      const safe = Number(obj.safe_count ?? 0);
      return `Loaded ${n} dishes (${safe} safe for your profile)`;
    }
    case "add_to_cart":
    case "update_cart_item":
    case "remove_from_cart":
    case "view_cart": {
      const items = Array.isArray(obj.items) ? obj.items.length : 0;
      return `Cart: ${items} item(s), total ₹${obj.total ?? 0}`;
    }
    case "preview_order": {
      const hv = obj.requires_high_value_confirmation ? " [>₹2000 re-confirm]" : "";
      return `Preview ready: ₹${obj.total ?? 0}, confirmation_id issued${hv}`;
    }
    case "place_order":
      return `Order ${obj.id ?? ""} placed (₹${obj.total ?? 0})`;
    case "track_order":
      return `Order ${obj.id ?? ""} status: ${obj.status ?? "unknown"}`;
    case "cancel_order":
      return `Order ${obj.id ?? ""} cancelled`;
    case "get_order_history": {
      const n = Array.isArray(obj.orders) ? obj.orders.length : 0;
      return `Loaded ${n} past order(s)`;
    }
    default:
      return "Completed";
  }
}
