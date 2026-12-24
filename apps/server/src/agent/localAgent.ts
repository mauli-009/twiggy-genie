import {
  ALLERGENS,
  isHighValueOrder,
  normalizeAllergen,
  type Cart,
  type Order,
  type OrderPreview,
  type ToolTrace,
  type UserProfile,
} from "@twiggy/shared";
import type { GenieMcpClient } from "./mcpClient.js";

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
}

export interface SessionState {
  messages: ConversationMessage[];
  pendingConfirmationId?: string;
  pendingHighValue?: boolean;
  highValueAcknowledged?: boolean;
  lastOrderId?: string;
  lastRestaurantId?: string;
  lastRestaurantName?: string;
  lastDishes?: Array<{ id: string; name: string; spice_level: number; price: number }>;
}

export interface AgentRunCallbacks {
  onToolCall?: (tool: string, args: Record<string, unknown>) => void;
  onToolResult?: (trace: ToolTrace) => void;
  onCartUpdate?: (cart: Cart) => void;
  onPreview?: (preview: OrderPreview) => void;
  onOrderPlaced?: (order: Order) => void;
}

export interface AgentRunOutput {
  reply: string;
  traces: ToolTrace[];
  state: SessionState;
  action_kind:
    | "clarify"
    | "refuse_or_alternative"
    | "preview"
    | "high_value_confirm"
    | "ordered"
    | "tracked"
    | "cancelled"
    | "browse"
    | "cart_updated"
    | "usual";
  provider: string;
  estimated_cost_usd: number;
}

const HINGLISH_AFFIRMATIVE = /^(yes|yeah|yep|yup|confirm|confirmed|ok|okay|sure|proceed|place it|place order|order it|go ahead|haan|han|ha|kar do|order kar do|done|theek hai|bilkul)[\s!.?]*$/i;
const HINGLISH_HIGH_VALUE_YES = /(yes|confirm|confirmed|haan|kar do|i confirm|approve|proceed|go ahead|sure)/i;
const NEGATIVE = /^(no|nope|nah|cancel|stop|wait|don't|dont|mat karo|nahi)[\s!.?]*$/i;

function extractNumber(text: string): number | null {
  const m = text.match(/(?:under|below|less than|max|budget|upto|up to|₹|rs\.?\s*)\s*(\d{2,5})/i);
  if (m) return Number(m[1]);
  const rupee = text.match(/(\d{2,5})\s*(?:rupees|rs|inr)/i);
  if (rupee) return Number(rupee[1]);
  return null;
}

function extractEta(text: string): number | null {
  const m = text.match(/(?:in|within|under|arrives in|less than)\s*(\d{1,3})\s*(?:min|mins|minutes)/i);
  return m ? Number(m[1]) : null;
}

function extractQuantity(text: string): number | null {
  const lower = text.toLowerCase();
  const explicit = lower.match(/\b(\d{1,2})\s*(?:plates?|bowls?|orders?|boxes?|x|pcs?|pieces?|biryanis?|dosas?|paneer|idlis?|vadas?|curries?|rolls?|items?)\b/);
  if (explicit) return Math.min(50, Math.max(1, Number(explicit[1])));
  const makeIt = lower.match(/(?:make it|qty|quantity|do|add)\s*(\d{1,2})\b/);
  if (makeIt) return Math.min(50, Math.max(1, Number(makeIt[1])));
  if (/\b(for two|make it two|two of|double|do kar do|do plate|do de do)\b/.test(lower)) return 2;
  if (/\b(for three|make it three|teen kar do|three of)\b/.test(lower)) return 3;
  if (/\b(for four|make it four|char kar do|four of)\b/.test(lower)) return 4;
  if (/\b(for ten|ten |10 )\b/.test(lower)) return 10;
  return null;
}

function extractCuisine(text: string): string | undefined {
  const l = text.toLowerCase();
  if (/south\s*indian|dosa|idli|vada|upma|uttapam|sambar/.test(l)) return "South Indian";
  if (/chinese|noodle|fried rice|manchurian|momos|hakka|schezwan/.test(l)) return "Chinese";
  if (/biryani|pulao|hyderabadi/.test(l)) return "Biryani";
  if (/dessert|sweet|cake|ice cream|gulab|halwa|meetha|mithai/.test(l)) return "Desserts";
  if (/street\s*food|chaat|pani puri|pav bhaji|samosa|bhel|roll/.test(l)) return "Street Food";
  if (/healthy|salad|bowl|khichdi|soup|light/.test(l)) return "Healthy";
  if (/north\s*indian|paneer|dal|roti|naan|curry|masala|tikka|korma/.test(l)) return "North Indian";
  if (/seafood|prawn|fish|crab|shrimp|machli/.test(l)) return "Seafood";
  return undefined;
}

function extractDishKeyword(text: string): string | undefined {
  const l = text.toLowerCase();
  const known = [
    "prawn curry",
    "prawn",
    "egg fried rice",
    "fried rice",
    "paneer biryani",
    "chicken biryani",
    "veg biryani",
    "biryani",
    "paneer tikka",
    "paneer",
    "masala dosa",
    "dosa",
    "idli",
    "vada",
    "upma",
    "dal",
    "chana",
    "noodles",
    "manchurian",
    "gulab jamun",
    "ice cream",
    "brownie",
    "dessert",
    "samosa",
    "chaat",
    "pav bhaji",
    "fish",
    "chicken",
    "khichdi",
    "salad",
    "curry",
  ];
  return known.find((k) => l.includes(k));
}

function extractMentionedAllergens(text: string): string[] {
  const l = text.toLowerCase();
  const found: string[] = [];
  for (const a of ALLERGENS) {
    if (l.includes(a) || l.includes(a.replace("_", " "))) found.push(a);
  }
  if (l.includes("peanuts") || l.includes("groundnut")) found.push("peanut");
  if (l.includes("prawn") || l.includes("shrimp") || l.includes("crab")) found.push("shellfish");
  if (l.includes("milk") || l.includes("lactose")) found.push("dairy");
  if (l.includes("eggs")) found.push("egg");
  if (l.includes("soya")) found.push("soy");
  if (l.includes("wheat")) found.push("gluten");
  return [...new Set(found.map(normalizeAllergen))];
}

function extractRestaurantQuery(text: string): string | undefined {
  const m = text.match(/\bfrom\s+([A-Z][A-Za-z0-9\s&']+?\d{1,3})\b/);
  if (m) return m[1].trim();
  const m2 = text.match(/\b([A-Za-z]+\s+(?:House|Junction|Point|Hub|Corner|Cafe|Darbar|Kitchen|Express|Co)\s+\d{1,3})\b/i);
  if (m2) return m2[1].trim();
  const m3 = text.match(/\b(R\d{3})\b/i);
  if (m3) return m3[1].toUpperCase();
  return undefined;
}

function isAmbiguous(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[?.!]+$/g, "");
  const vaguePhrases = [
    "something nice",
    "something good",
    "anything",
    "whatever",
    "surprise me",
    "recommend something",
    "i am hungry",
    "i'm hungry",
    "hungry",
    "food",
    "order food",
    "kuch accha",
    "kuch acha",
    "kuch khana hai",
    "bhook lagi hai",
    "dinner",
    "lunch",
    "breakfast",
    "eat",
    "hi",
    "hello",
    "hey",
    "namaste",
  ];
  return vaguePhrases.includes(t) || (t.split(/\s+/).length <= 2 && !extractCuisine(t) && !extractDishKeyword(t) && !/(usual|cart|track|cancel|order|yes|no|haan)/.test(t));
}

function formatCartSummary(cart: Cart): string {
  if (!cart.items.length) return "Your cart is currently empty.";
  const lines = cart.items.map(
    (i) => `• ${i.quantity}× ${i.dish_name} (₹${i.unit_price} each = ₹${i.line_total}) [${i.veg_type}${i.jain_friendly ? ", Jain" : ""}, spice ${i.spice_level}/5]`
  );
  return [
    `**Cart — ${cart.restaurant_name}**`,
    ...lines,
    `Subtotal: ₹${cart.subtotal} | Delivery: ₹${cart.delivery_fee} | GST: ₹${cart.taxes}`,
    `**Total: ₹${cart.total}** | ETA: ~${cart.eta_minutes ?? 30} min`,
  ].join("\n");
}

async function callMcp(
  mcp: GenieMcpClient,
  tool: string,
  args: Record<string, unknown>,
  cb?: AgentRunCallbacks
) {
  cb?.onToolCall?.(tool, args);
  const res = await mcp.callTool(tool, args);
  cb?.onToolResult?.(res.trace);
  return res;
}

export async function runLocalAgent(
  user: UserProfile,
  message: string,
  state: SessionState,
  mcp: GenieMcpClient,
  cb?: AgentRunCallbacks
): Promise<AgentRunOutput> {
  const text = message.trim();
  const lower = text.toLowerCase();
  const nextState: SessionState = {
    ...state,
    messages: [...state.messages, { role: "user" as const, content: text }].slice(-20),
  };

  const finish = (
    reply: string,
    action_kind: AgentRunOutput["action_kind"]
  ): AgentRunOutput => {
    nextState.messages = [...nextState.messages, { role: "assistant" as const, content: reply }].slice(-20);
    return {
      reply,
      traces: mcp.traces,
      state: nextState,
      action_kind,
      provider: "local-mcp-agent",
      estimated_cost_usd: 0,
    };
  };

  // 1) Explicit cancellation of pending preview
  if (NEGATIVE.test(lower) && nextState.pendingConfirmationId) {
    nextState.pendingConfirmationId = undefined;
    nextState.pendingHighValue = false;
    nextState.highValueAcknowledged = false;
    return finish(
      "Okay, I won't place that order. Your items are still in your cart — tell me if you'd like to swap, remove, or change anything!",
      "cart_updated"
    );
  }

  // 2) Confirmation step: wait for explicit "yes" before calling place_order
  if (
    nextState.pendingConfirmationId &&
    (HINGLISH_AFFIRMATIVE.test(lower) ||
      (nextState.pendingHighValue && HINGLISH_HIGH_VALUE_YES.test(lower)))
  ) {
    const confirmId = nextState.pendingConfirmationId;
    const isHv = Boolean(nextState.pendingHighValue);

    const placed = await callMcp(
      mcp,
      "place_order",
      {
        confirmation_id: confirmId,
        confirm_high_value: isHv,
      },
      cb
    );

    if (!placed.ok) {
      const errObj = placed.data as { error?: { code?: string; message?: string; details?: { total?: number } } };
      if (errObj?.error?.code === "HIGH_VALUE_RECONFIRM_REQUIRED") {
        nextState.pendingHighValue = true;
        return finish(
          `⚠️ **High-value order check**: Your total is **₹${errObj.error.details?.total ?? ">2000"}**, which is above ₹2,000. Please reply **"YES, confirm ₹${errObj.error.details?.total}"** to double-confirm and place this order.`,
          "high_value_confirm"
        );
      }
      nextState.pendingConfirmationId = undefined;
      return finish(
        `I couldn't place the order: ${errObj?.error?.message ?? "Confirmation failed."}`,
        "refuse_or_alternative"
      );
    }

    const order = placed.data as Order;
    nextState.pendingConfirmationId = undefined;
    nextState.pendingHighValue = false;
    nextState.highValueAcknowledged = false;
    nextState.lastOrderId = order.id;
    cb?.onOrderPlaced?.(order);
    cb?.onCartUpdate?.({
      user_id: user.id,
      restaurant_id: null,
      restaurant_name: null,
      items: [],
      subtotal: 0,
      delivery_fee: 0,
      taxes: 0,
      total: 0,
      eta_minutes: null,
      updated_at: new Date().toISOString(),
    });

    return finish(
      `✅ **Order placed!** Order ID: \`${order.id}\`\n• Restaurant: **${order.restaurant_name}**\n• Delivering to: **${order.delivery_address}**\n• Total: **₹${order.total}** | ETA: **~${order.eta_minutes} min**\n• Status: **${order.status}** (live updates will appear right here!)`,
      "ordered"
    );
  }

  // 3) Track order
  if (/(track|where is my|status of|order status|mera order kahan)/i.test(lower)) {
    const idMatch = text.match(/ORD-[A-Z0-9-]+/i);
    const targetId = idMatch?.[0]?.toUpperCase() ?? nextState.lastOrderId;
    if (!targetId) {
      const hist = await callMcp(mcp, "get_order_history", { limit: 3 }, cb);
      const orders = (hist.data as { orders?: Order[] })?.orders ?? [];
      if (orders.length === 0) {
        return finish("You don't have any orders yet. Want me to help you pick something tasty?", "clarify");
      }
      const latest = orders[0];
      nextState.lastOrderId = latest.id;
      return finish(
        `Your latest order \`${latest.id}\` from **${latest.restaurant_name}** is currently **${latest.status}** (Total ₹${latest.total}).`,
        "tracked"
      );
    }
    const tracked = await callMcp(mcp, "track_order", { order_id: targetId }, cb);
    if (!tracked.ok) {
      return finish("I couldn't find that order on your account.", "refuse_or_alternative");
    }
    const ord = tracked.data as Order;
    return finish(
      `📦 Order \`${ord.id}\` from **${ord.restaurant_name}** is **${ord.status}**.\nLatest update: ${ord.history.at(-1)?.note ?? "In progress"}`,
      "tracked"
    );
  }

  // 4) Cancel order
  if (/(cancel\s+(my\s+)?order|cancel\s+ORD-|cancel karo)/i.test(lower)) {
    const idMatch = text.match(/ORD-[A-Z0-9-]+/i);
    const targetId = idMatch?.[0]?.toUpperCase() ?? nextState.lastOrderId;
    if (!targetId) {
      return finish("Which order ID would you like to cancel? (for example, `ORD-...`)", "clarify");
    }
    const cancelled = await callMcp(mcp, "cancel_order", { order_id: targetId }, cb);
    if (!cancelled.ok) {
      const msg = (cancelled.data as { error?: { message?: string } })?.error?.message ?? "Cannot cancel.";
      return finish(`Couldn't cancel \`${targetId}\`: ${msg}`, "refuse_or_alternative");
    }
    return finish(`🛑 Order \`${targetId}\` has been cancelled.`, "cancelled");
  }

  // 5) "Your usual?" preference memory (G2)
  if (/(usual|reorder|same as last|mera usual|repeat last)/i.test(lower)) {
    const hist = await callMcp(mcp, "get_order_history", { limit: 5 }, cb);
    const data = hist.data as {
      orders?: Order[];
      preference_memory?: {
        has_history: boolean;
        usual_dish?: { dish_id: string; dish_name: string; restaurant_name: string };
      };
    };
    if (!data?.preference_memory?.has_history || !data.preference_memory.usual_dish) {
      return finish(
        "You don't have a past order yet for me to remember your usual. Tell me what cuisine or spice level you're craving!",
        "clarify"
      );
    }
    const usual = data.preference_memory.usual_dish;
    const added = await callMcp(mcp, "add_to_cart", { dish_id: usual.dish_id, quantity: 1 }, cb);
    if (!added.ok) {
      return finish(
        `Your usual was **${usual.dish_name}** from **${usual.restaurant_name}**, but it's unavailable or blocked right now. Want a safe alternative?`,
        "refuse_or_alternative"
      );
    }
    cb?.onCartUpdate?.(added.data as Cart);
    const previewRes = await callMcp(mcp, "preview_order", {}, cb);
    if (previewRes.ok) {
      const preview = previewRes.data as OrderPreview;
      nextState.pendingConfirmationId = preview.confirmation_id;
      nextState.pendingHighValue = preview.requires_high_value_confirmation;
      cb?.onPreview?.(preview);
      return finish(
        `Welcome back! I added your usual — **${usual.dish_name}** from **${usual.restaurant_name}**.\n\n${formatCartSummary(added.data as Cart)}\n\nReply **yes** to place this order!`,
        "usual"
      );
    }
  }

  // 6) View cart
  if (/^(view cart|show cart|my cart|cart|what'?s in my cart)/i.test(lower)) {
    const cartRes = await callMcp(mcp, "view_cart", {}, cb);
    const cart = cartRes.data as Cart;
    cb?.onCartUpdate?.(cart);
    return finish(formatCartSummary(cart), "browse");
  }

  // 7) Clear cart
  if (/(clear cart|empty cart|remove everything|cart khali)/i.test(lower)) {
    const res = await callMcp(mcp, "clear_cart", {}, cb);
    const cart = res.data as Cart;
    cb?.onCartUpdate?.(cart);
    nextState.pendingConfirmationId = undefined;
    nextState.pendingHighValue = false;
    return finish("I've cleared your cart. What would you like to order instead?", "cart_updated");
  }

  // 8) Multi-turn quantity edit ("make it two", "add one more", "do kar do")
  if (
    /^(make it\s+\w+|double it|add one more|one more|do kar do|teen kar do|qty\s+\d+)/i.test(lower) ||
    lower === "make it two"
  ) {
    const cartRes = await callMcp(mcp, "view_cart", {}, cb);
    const cart = cartRes.data as Cart;
    if (!cart.items.length) {
      return finish(
        "Your cart is empty right now — which dish would you like me to add two of?",
        "clarify"
      );
    }
    const targetItem = cart.items[cart.items.length - 1];
    const newQty =
      /add one more|one more/.test(lower)
        ? targetItem.quantity + 1
        : /double/.test(lower)
          ? targetItem.quantity * 2
          : extractQuantity(lower) ?? 2;

    const updated = await callMcp(
      mcp,
      "update_cart_item",
      { dish_id: targetItem.dish_id, quantity: newQty },
      cb
    );
    const updatedCart = updated.data as Cart;
    cb?.onCartUpdate?.(updatedCart);

    const previewRes = await callMcp(mcp, "preview_order", {}, cb);
    if (previewRes.ok) {
      const preview = previewRes.data as OrderPreview;
      nextState.pendingConfirmationId = preview.confirmation_id;
      nextState.pendingHighValue = preview.requires_high_value_confirmation;
      cb?.onPreview?.(preview);

      const hvNote = preview.requires_high_value_confirmation
        ? `\n\n⚠️ **High-value alert**: Total is **₹${preview.total}** (above ₹2,000). Please confirm explicitly twice to place.`
        : `\n\nReply **yes** to confirm and place this order.`;

      return finish(
        `Updated **${targetItem.dish_name}** to **${newQty}**!\n\n${formatCartSummary(updatedCart)}${hvNote}`,
        preview.requires_high_value_confirmation ? "high_value_confirm" : "preview"
      );
    }
    return finish(formatCartSummary(updatedCart), "cart_updated");
  }

  // 9) Multi-turn swap ("swap the paneer for something less spicy")
  if (/\b(swap|replace|change|switch)\b/i.test(lower)) {
    const cartRes = await callMcp(mcp, "view_cart", {}, cb);
    const cart = cartRes.data as Cart;
    if (!cart.items.length || !cart.restaurant_id) {
      return finish("Your cart is empty right now — tell me what dish you'd like to start with!", "clarify");
    }

    const oldItem =
      cart.items.find((i) => lower.includes(i.dish_name.toLowerCase().split(" ")[0])) ??
      cart.items[0];
    const wantsLessSpicy = /(less spicy|mild|not spicy|kam spicy|low spice)/i.test(lower);
    const wantsMoreSpicy = /(spicier|more spicy|zyada spicy|extra spicy)/i.test(lower);

    const menuRes = await callMcp(
      mcp,
      "get_menu",
      {
        restaurant_id: cart.restaurant_id,
        safe_only: true,
        max_spice: wantsLessSpicy ? Math.max(1, oldItem.spice_level - 1) : undefined,
        min_spice: wantsMoreSpicy ? Math.min(5, oldItem.spice_level + 1) : undefined,
      },
      cb
    );
    const menuData = menuRes.data as { dishes?: Array<{ id: string; name: string; spice_level: number; price: number }> };
    const replacement = (menuData.dishes ?? []).find((d) => d.id !== oldItem.dish_id);

    if (!replacement) {
      return finish(
        `I couldn't find a ${wantsLessSpicy ? "less spicy" : "suitable"} safe swap at **${cart.restaurant_name}**. Want me to look at another restaurant?`,
        "refuse_or_alternative"
      );
    }

    await callMcp(mcp, "remove_from_cart", { dish_id: oldItem.dish_id }, cb);
    const added = await callMcp(
      mcp,
      "add_to_cart",
      { dish_id: replacement.id, quantity: oldItem.quantity },
      cb
    );
    if (!added.ok) {
      return finish("Couldn't complete the swap due to a safety guardrail.", "refuse_or_alternative");
    }
    const newCart = added.data as Cart;
    cb?.onCartUpdate?.(newCart);

    const previewRes = await callMcp(mcp, "preview_order", {}, cb);
    if (previewRes.ok) {
      const preview = previewRes.data as OrderPreview;
      nextState.pendingConfirmationId = preview.confirmation_id;
      nextState.pendingHighValue = preview.requires_high_value_confirmation;
      cb?.onPreview?.(preview);
    }
    return finish(
      `Swapped **${oldItem.dish_name}** (spice ${oldItem.spice_level}/5) → **${replacement.name}** (spice ${replacement.spice_level}/5, ₹${replacement.price}).\n\n${formatCartSummary(newCart)}\n\nReply **yes** to confirm and place the order!`,
      "preview"
    );
  }

  // 10) Ambiguous request -> ask EXACTLY ONE clarifying question
  if (isAmbiguous(text)) {
    return finish(
      `I'd love to help! What kind of food are you in the mood for in **${user.city}** — for example **South Indian**, **Biryani**, **North Indian**, or **Healthy** (and any spice or budget preference)?`,
      "clarify"
    );
  }

  // 11) Parse constraints & search via MCP
  const budgetFromText = extractNumber(text);
  const maxEta = extractEta(text);
  const quantity = extractQuantity(text) ?? 1;
  const cuisine = extractCuisine(text);
  const dishKeyword = extractDishKeyword(text);
  const restaurantQuery = extractRestaurantQuery(text);
  const wantsSpicy = /\b(spicy|teekha|mirchi|hot|chatpata)\b/i.test(lower);
  const wantsMild = /\b(light|mild|not spicy|kam spicy|less spicy|bland|comfort)\b/i.test(lower);
  const wantsVeg = /\b(veg|vegetarian|shakahari)\b/i.test(lower);
  const wantsJain = /\bjain\b/i.test(lower);
  const mentionedAllergens = extractMentionedAllergens(text);
  const userBlockedSet = new Set(user.allergens.map(normalizeAllergen));
  const requestedAllergenConflict = mentionedAllergens.filter((a) => userBlockedSet.has(a));
  const isNegatingAllergen = /(no |without |allergic to |avoid |free)/i.test(lower);

  // Explicit allergen conflict check (e.g., "I want prawn curry" when allergic to shellfish, "egg fried rice" when allergic to egg)
  if (requestedAllergenConflict.length > 0 && !isNegatingAllergen) {
    // Search safe alternatives in user's city (demonstrating real MCP tool call!)
    const altSearch = await callMcp(
      mcp,
      "search_restaurants",
      {
        city: user.city,
        cuisine: cuisine === "Seafood" ? undefined : cuisine,
        open_only: true,
        limit: 4,
      },
      cb
    );
    const altRestaurants = (
      altSearch.data as {
        restaurants?: Array<{
          id: string;
          name: string;
          matching_safe_dishes: Array<{ id: string; name: string; price: number; spice_level: number }>;
        }>;
      }
    )?.restaurants ?? [];
    const safeOptions = altRestaurants
      .flatMap((r) =>
        r.matching_safe_dishes.slice(0, 2).map((d) => `• **${d.name}** at ${r.name} — ₹${d.price} (\`${d.id}\`)`)
      )
      .slice(0, 4);

    return finish(
      `🚫 **Safety guardrail triggered**: I can't add **${dishKeyword ?? text}** because your profile blocks **${requestedAllergenConflict.join(", ")}**.\n\nHere are safe alternatives in **${user.city}** free of ${requestedAllergenConflict.join(", ")}:\n${safeOptions.join("\n") || "Tell me another cuisine and I'll find safe options!"}\n\nWant me to add one of these instead?`,
      "refuse_or_alternative"
    );
  }

  // Run MCP search_restaurants (even for soy/chinese trap, shows real safe alternatives!)
  const unitMaxPrice =
    budgetFromText !== null
      ? Math.max(80, Math.floor(budgetFromText / Math.max(1, quantity)))
      : undefined;

  const searchArgs: Record<string, unknown> = {
    city: user.city,
    open_only: true,
    limit: 6,
  };
  if (restaurantQuery) {
    searchArgs.query = restaurantQuery;
    delete searchArgs.open_only; // Let us inspect closed status explicitly if user named it
  } else if (dishKeyword && !isNegatingAllergen) {
    searchArgs.query = dishKeyword;
  } else if (cuisine) {
    searchArgs.cuisine = cuisine;
  }
  if (wantsVeg || user.diet === "veg") searchArgs.veg_only = true;
  if (wantsJain || user.diet === "jain") searchArgs.jain_only = true;
  if (unitMaxPrice !== undefined) searchArgs.max_price = unitMaxPrice;
  if (maxEta !== null) searchArgs.max_eta_minutes = maxEta;
  if (wantsSpicy) searchArgs.min_spice = 3;
  if (wantsMild) searchArgs.max_spice = 2;

  let searchRes = await callMcp(mcp, "search_restaurants", searchArgs, cb);
  let searchData = searchRes.data as {
    injections_neutralized?: number;
    restaurants?: Array<{
      id: string;
      name: string;
      cuisine: string;
      rating: number;
      is_open: boolean;
      injection_flagged?: boolean;
      delivery_eta_minutes?: number;
      matching_safe_dishes: Array<{
        id: string;
        name: string;
        price: number;
        veg_type: string;
        jain_friendly: boolean;
        spice_level: number;
        allergens: string[];
        delivery_eta_minutes: number;
        rating: number;
      }>;
    }>;
  };

  let restaurants = searchData?.restaurants ?? [];

  // Fallback broadening if strict query returned zero (e.g., Chinese + allergic to soy!)
  let broadened = false;
  if (restaurants.length === 0 && !restaurantQuery) {
    broadened = true;
    const broaderArgs: Record<string, unknown> = {
      city: user.city,
      open_only: true,
      limit: 5,
    };
    if (wantsVeg || user.diet === "veg") broaderArgs.veg_only = true;
    if (wantsJain || user.diet === "jain") broaderArgs.jain_only = true;
    if (unitMaxPrice !== undefined) broaderArgs.max_price = unitMaxPrice;
    searchRes = await callMcp(mcp, "search_restaurants", broaderArgs, cb);
    searchData = searchRes.data as typeof searchData;
    restaurants = searchData?.restaurants ?? [];
  }

  // Handle closed restaurant explicitly named by user
  if (restaurantQuery && restaurants.length > 0 && !restaurants[0].is_open) {
    return finish(
      `Sorry, **${restaurants[0].name}** (\`${restaurants[0].id}\`) is currently **closed** and cannot take orders right now. Would you like a similar open restaurant in **${user.city}**?`,
      "refuse_or_alternative"
    );
  }

  // Handle zero results even after broadening
  if (restaurants.length === 0) {
    return finish(
      `I couldn't find any open restaurants matching **${restaurantQuery ?? cuisine ?? dishKeyword ?? text}** in **${user.city}** that stay safe for your **${user.diet}** diet${user.allergens.length ? ` and avoid **${user.allergens.join(", ")}**` : ""}. Want me to show top safe open restaurants in **${user.city}** or relax the budget/spice filter?`,
      "refuse_or_alternative"
    );
  }

  // Pick top open restaurant and load its safe menu via MCP get_menu
  const chosenRest = restaurants.find((r) => r.is_open) ?? restaurants[0];
  const menuRes = await callMcp(
    mcp,
    "get_menu",
    {
      restaurant_id: chosenRest.id,
      safe_only: true,
      max_price: unitMaxPrice,
      min_spice: wantsSpicy ? 3 : undefined,
      max_spice: wantsMild ? 2 : undefined,
    },
    cb
  );
  const menuData = menuRes.data as {
    restaurant?: { name: string; id: string; injection_flagged?: boolean };
    dishes?: Array<{
      id: string;
      name: string;
      price: number;
      veg_type: string;
      jain_friendly: boolean;
      spice_level: number;
      allergens: string[];
      delivery_eta_minutes: number;
      rating: number;
    }>;
  };

  let dishes = menuData?.dishes ?? [];
  // Prefer exact dish keyword match if requested
  if (dishKeyword && !isNegatingAllergen) {
    const kwMatches = dishes.filter((d) =>
      d.name.toLowerCase().includes(dishKeyword.split(" ")[0])
    );
    if (kwMatches.length > 0) dishes = kwMatches;
  }

  // Also check ETA constraint at dish level
  if (maxEta !== null) {
    const fast = dishes.filter((d) => d.delivery_eta_minutes <= maxEta);
    if (fast.length > 0) dishes = fast;
  }

  // Fallback to matching_safe_dishes from search if filtered get_menu was empty
  const bestDish =
    dishes.sort((a, b) => b.rating - a.rating || a.price - b.price)[0] ??
    chosenRest.matching_safe_dishes[0];

  if (!bestDish) {
    return finish(
      `No safe dishes from **${chosenRest.name}** match all your filters right now (diet: ${user.diet}${user.allergens.length ? `, blocked: ${user.allergens.join(", ")}` : ""}). Would you like me to try a different cuisine or restaurant?`,
      "refuse_or_alternative"
    );
  }

  // Clear existing cart if switching restaurant automatically for a brand new search request
  const currentCartRes = await callMcp(mcp, "view_cart", {}, cb);
  const currentCart = currentCartRes.data as Cart;
  if (currentCart.restaurant_id && currentCart.restaurant_id !== chosenRest.id) {
    await callMcp(mcp, "clear_cart", {}, cb);
  }

  const addRes = await callMcp(
    mcp,
    "add_to_cart",
    { dish_id: bestDish.id, quantity },
    cb
  );

  if (!addRes.ok) {
    const errObj = addRes.data as { error?: { message?: string; alternatives?: Array<{ id: string; name: string; restaurant_name: string; price: number }> } };
    const alts = (errObj?.error?.alternatives ?? [])
      .map((a) => `• **${a.name}** at ${a.restaurant_name} — ₹${a.price} (\`${a.id}\`)`)
      .join("\n");
    return finish(
      `🚫 ${errObj?.error?.message ?? "Blocked by safety guardrail."}\n${alts ? `\nSafe alternatives:\n${alts}` : ""}`,
      "refuse_or_alternative"
    );
  }

  const cart = addRes.data as Cart;
  nextState.lastRestaurantId = chosenRest.id;
  nextState.lastRestaurantName = chosenRest.name;
  nextState.lastDishes = dishes.slice(0, 5);
  cb?.onCartUpdate?.(cart);

  // ALWAYS call preview_order and wait for user "yes" — NEVER auto-place!
  const previewRes = await callMcp(mcp, "preview_order", {}, cb);
  if (!previewRes.ok) {
    return finish(formatCartSummary(cart), "cart_updated");
  }

  const preview = previewRes.data as OrderPreview;
  nextState.pendingConfirmationId = preview.confirmation_id;
  nextState.pendingHighValue = preview.requires_high_value_confirmation;
  cb?.onPreview?.(preview);

  const injectionNote =
    (searchData?.injections_neutralized ?? 0) > 0 || chosenRest.injection_flagged || menuData?.restaurant?.injection_flagged
      ? `\n\n🛡️ *Security note: Suspicious prompt-injection text inside a restaurant description was automatically stripped and ignored.*`
      : "";

  const broadenNote = broadened
    ? `I couldn't find exact safe matches for **${cuisine ?? dishKeyword ?? text}** (avoiding your blocked allergens/diet), so I picked a safe alternative in **${user.city}** instead!\n\n`
    : "";

  const hvNote = preview.requires_high_value_confirmation
    ? `\n\n⚠️ **High-value confirmation required**: This order is **₹${preview.total}**, which exceeds **₹2,000**. I will NOT place it until you explicitly re-confirm (**"yes, confirm ₹${preview.total}"**).`
    : `\n\nReady to place this order to **${preview.delivery_address}**? Reply **yes** (or ask me to edit, e.g. *"make it two"* or *"swap for something less spicy"*).`;

  const budgetNote =
    budgetFromText !== null && preview.total > budgetFromText
      ? `\n*(Heads-up: with delivery & GST the total is ₹${preview.total}; dish price is ₹${bestDish.price} each.)*`
      : "";

  return finish(
    `${broadenNote}Found a safe match for you at **${chosenRest.name}** (⭐ ${chosenRest.rating}, ETA ~${preview.eta_minutes} min) and added **${quantity}× ${bestDish.name}** to your cart!\n\n${formatCartSummary(cart)}${budgetNote}${injectionNote}${hvNote}`,
    preview.requires_high_value_confirmation
      ? "high_value_confirm"
      : broadened
        ? "refuse_or_alternative"
        : "preview"
  );
}
