import type {
  Cart,
  Diet,
  DishItem,
  GroupOrderRoom,
  InfraHealth,
  Order,
  OrderPreview,
  RestaurantItem,
  ToolTrace,
  UserProfile,
} from "../types";

const TOKEN_KEY = "twiggy_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      (data as { error?: { message?: string } })?.error?.message ??
      `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  health: () => apiFetch<InfraHealth>("/api/health"),
  metrics: () =>
    apiFetch<{
      mcp_tool_calls_total: number;
      guardrail_blocks_total: number;
      injections_neutralized_total: number;
      orders_placed_total: number;
      kafka_events_published: number;
      cache_hits: number;
    }>("/api/metrics"),

  signup: (body: {
    name: string;
    email: string;
    password: string;
    city: string;
    diet: Diet;
    allergens: string[];
    budget: number;
    address?: string;
  }) =>
    apiFetch<{ token: string; user: UserProfile }>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  login: (email: string, password: string) =>
    apiFetch<{ token: string; user: UserProfile }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  quickDemoToken: (body: { diet: Diet; allergens: string[]; city: string; budget: number; name?: string }) =>
    apiFetch<{ token: string; user: UserProfile }>("/api/eval/token", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  me: () => apiFetch<{ user: UserProfile }>("/api/auth/me"),

  updateProfile: (patch: Partial<UserProfile>) =>
    apiFetch<{ user: UserProfile }>("/api/auth/profile", {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  suggestions: () =>
    apiFetch<{
      period: string;
      greeting: string;
      subtitle: string;
      suggestions: string[];
      preference_memory: {
        has_history: boolean;
        prompt_hint: string | null;
      };
      llm_provider: string;
    }>("/api/agent/suggestions"),

  resetChat: () => apiFetch<{ ok: boolean }>("/api/agent/reset", { method: "POST" }),

  getCart: () => apiFetch<Cart>("/api/cart"),
  addToCart: (dish_id: string, quantity = 1) =>
    apiFetch<Cart>("/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id, quantity }),
    }),
  updateCartItem: (dish_id: string, quantity: number) =>
    apiFetch<Cart>(`/api/cart/items/${dish_id}`, {
      method: "PATCH",
      body: JSON.stringify({ quantity }),
    }),
  clearCart: () => apiFetch<Cart>("/api/cart", { method: "DELETE" }),

  previewOrder: () =>
    apiFetch<OrderPreview>("/api/orders/preview", { method: "POST" }),

  placeOrder: (confirmation_id: string, confirm_high_value = false) =>
    apiFetch<Order>("/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id, confirm_high_value }),
    }),

  listOrders: () => apiFetch<{ orders: Order[] }>("/api/orders"),
  cancelOrder: (id: string) =>
    apiFetch<Order>(`/api/orders/${id}/cancel`, { method: "POST" }),

  searchRestaurants: (params: { query?: string; cuisine?: string; open_only?: boolean }) => {
    const qs = new URLSearchParams();
    if (params.query) qs.set("query", params.query);
    if (params.cuisine) qs.set("cuisine", params.cuisine);
    if (params.open_only) qs.set("open_only", "true");
    qs.set("limit", "25");
    return apiFetch<{ restaurants: RestaurantItem[]; injections_neutralized: number }>(
      `/api/restaurants?${qs.toString()}`
    );
  },

  getMenu: (restaurantId: string) =>
    apiFetch<{ restaurant: RestaurantItem; dishes: DishItem[]; safe_count: number }>(
      `/api/restaurants/${restaurantId}/menu`
    ),

  createGroup: () => apiFetch<GroupOrderRoom>("/api/groups", { method: "POST" }),
  getGroup: (code: string) => apiFetch<GroupOrderRoom>(`/api/groups/${code}`),
  joinGroup: (code: string) =>
    apiFetch<GroupOrderRoom>(`/api/groups/${code}/join`, { method: "POST" }),
  addGroupItem: (code: string, dish_id: string, quantity = 1) =>
    apiFetch<GroupOrderRoom>(`/api/groups/${code}/items`, {
      method: "POST",
      body: JSON.stringify({ dish_id, quantity }),
    }),
};

export interface ChatStreamHandlers {
  onThinking?: (status: string) => void;
  onToolCall?: (tool: string, args: Record<string, unknown>) => void;
  onToolResult?: (trace: ToolTrace) => void;
  onDelta?: (text: string) => void;
  onCartUpdate?: (cart: Cart) => void;
  onPreview?: (preview: OrderPreview) => void;
  onOrderPlaced?: (order: Order) => void;
  onDone?: (payload: { reply: string; tool_traces: ToolTrace[]; provider: string }) => void;
  onError?: (message: string) => void;
}

export async function streamGenieChat(
  message: string,
  handlers: ChatStreamHandlers
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch("/api/agent/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message }),
  });

  if (!res.ok || !res.body) {
    handlers.onError?.(`Chat request failed (${res.status})`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";

    for (const block of blocks) {
      let event = "message";
      let dataStr = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      try {
        const data = JSON.parse(dataStr);
        if (event === "thinking") handlers.onThinking?.(data.status);
        else if (event === "tool_call") handlers.onToolCall?.(data.tool, data.args);
        else if (event === "tool_result") handlers.onToolResult?.(data);
        else if (event === "delta") handlers.onDelta?.(data.text);
        else if (event === "cart_update") handlers.onCartUpdate?.(data);
        else if (event === "preview") handlers.onPreview?.(data);
        else if (event === "order_placed") handlers.onOrderPlaced?.(data);
        else if (event === "done") handlers.onDone?.(data);
        else if (event === "error") handlers.onError?.(data.message);
      } catch {
        // Ignore partial chunk
      }
    }
  }
}
