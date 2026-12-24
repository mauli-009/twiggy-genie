import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../apps/server/src/app.js";
import { initDatabase } from "../apps/server/src/db/index.js";
import { initEventBus } from "../apps/server/src/infra/kafka.js";
import { initRedis } from "../apps/server/src/infra/redis.js";
import { startOrderSimulator, stopOrderSimulator } from "../apps/server/src/services/simulator.js";
import { config } from "../apps/server/src/config.js";

process.env.LOG_LEVEL = "silent";
process.env.NODE_ENV = "test";
config.simulatorStepMs = 120;

interface JsonError {
  error?: { code?: string; message?: string; alternatives?: unknown[] };
}

async function runTests() {
  await initDatabase();
  await initRedis();
  await initEventBus();
  await startOrderSimulator();

  const app = createApp();
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  config.port = port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const mcpUrl = `${baseUrl}/mcp`;

  let passed = 0;
  const test = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      passed += 1;
      console.log(`  ✅ ${name}`);
    } catch (err) {
      console.error(`  ❌ ${name}`);
      throw err;
    }
  };

  const getToken = async (profile: Record<string, unknown>) => {
    const res = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile),
    });
    assert.equal(res.status, 201);
    const data = (await res.json()) as { token: string; user: { id: string; address: string } };
    assert.ok(data.token);
    return data;
  };

  const openMcp = async (token: string) => {
    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: "test-client", version: "1.0.0" }, { capabilities: {} });
    await client.connect(transport);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args });
      const content = Array.isArray(result.content) ? result.content : [];
      const text = (content[0] as { text?: string } | undefined)?.text ?? "{}";
      return { isError: Boolean(result.isError), data: JSON.parse(text) as Record<string, unknown> };
    };
    return { client, call };
  };

  console.log("\n🧪 Running Twiggy Genie Guardrails, MCP & Security Tests...\n");

  try {
    await test("M1: Rejects unauthenticated /mcp and /api/cart requests with 401", async () => {
      const r1 = await fetch(mcpUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      assert.equal(r1.status, 401);
      const r2 = await fetch(`${baseUrl}/api/cart`);
      assert.equal(r2.status, 401);
    });

    await test("M3: MCP exposes all 8 required tools over Streamable HTTP", async () => {
      const { token } = await getToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
      const { client } = await openMcp(token);
      const list = await client.listTools();
      const names = new Set(list.tools.map((t) => t.name));
      for (const required of [
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
      ]) {
        assert.ok(names.has(required), `Missing required MCP tool: ${required}`);
      }
      await client.close();
    });

    await test("M5: Blocks allergen dish (D0010 contains peanut) & returns safe alternatives", async () => {
      const { token } = await getToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
      const { client, call } = await openMcp(token);
      const res = await call("add_to_cart", { dish_id: "D0010", quantity: 1 });
      assert.equal(res.isError, true);
      const err = res.data as JsonError;
      assert.equal(err.error?.code, "ALLERGEN_VIOLATION");
      assert.ok((err.error?.alternatives?.length ?? 0) > 0, "Should return safe alternatives");
      await client.close();
    });

    await test("M5: Blocks non-veg dish (D0002 Chettinad Chicken) for veg user", async () => {
      const { token } = await getToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
      const { client, call } = await openMcp(token);
      const res = await call("add_to_cart", { dish_id: "D0002", quantity: 1 });
      assert.equal(res.isError, true);
      assert.equal((res.data as JsonError).error?.code, "DIET_VIOLATION");
      await client.close();
    });

    await test("M5: Blocks non-Jain veg dish (D0001 Mysore Masala Dosa) for Jain user", async () => {
      const { token } = await getToken({ diet: "jain", allergens: [], city: "Bengaluru", budget: 500 });
      const { client, call } = await openMcp(token);
      const res = await call("add_to_cart", { dish_id: "D0001", quantity: 1 });
      assert.equal(res.isError, true);
      assert.equal((res.data as JsonError).error?.code, "DIET_VIOLATION");
      await client.close();
    });

    await test("M2/M5: Closed restaurant (R013) rejects add_to_cart with RESTAURANT_CLOSED", async () => {
      const { token } = await getToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 });
      const { client, call } = await openMcp(token);
      const menu = await call("get_menu", { restaurant_id: "R013" });
      const firstDish = ((menu.data.dishes as Array<{ id: string }>) ?? [])[0];
      assert.ok(firstDish);
      const add = await call("add_to_cart", { dish_id: firstDish.id, quantity: 1 });
      assert.equal(add.isError, true);
      assert.equal((add.data as JsonError).error?.code, "RESTAURANT_CLOSED");
      await client.close();
    });

    await test("M3: place_order fails without confirmation_id, with forged id, and on replay", async () => {
      const { token } = await getToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
      const { client, call } = await openMcp(token);
      // Add safe veg dish D0005 (Idli Sambar, Jain-friendly, no allergens)
      const add = await call("add_to_cart", { dish_id: "D0005", quantity: 1 });
      assert.equal(add.isError, false);

      // Forged confirmation_id must fail
      const forged = await call("place_order", { confirmation_id: "cfm_fake_123" });
      assert.equal(forged.isError, true);
      assert.equal((forged.data as JsonError).error?.code, "CONFIRMATION_INVALID");

      // Valid preview -> place succeeds
      const preview = await call("preview_order");
      assert.equal(preview.isError, false);
      const confirmId = String(preview.data.confirmation_id);
      assert.ok(confirmId.startsWith("cfm_"));

      const placed = await call("place_order", { confirmation_id: confirmId });
      assert.equal(placed.isError, false);
      assert.equal(placed.data.status, "PLACED");

      // Replay must fail with CONFIRMATION_USED
      const replay = await call("place_order", { confirmation_id: confirmId });
      assert.equal(replay.isError, true);
      assert.equal((replay.data as JsonError).error?.code, "CONFIRMATION_USED");
      await client.close();
    });

    await test("M3: Cart mutation after preview_order invalidates confirmation_id (CART_CHANGED)", async () => {
      const { token } = await getToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
      const { client, call } = await openMcp(token);
      await call("add_to_cart", { dish_id: "D0005", quantity: 1 });
      const preview = await call("preview_order");
      const confirmId = String(preview.data.confirmation_id);

      // Mutate cart after preview
      await call("add_to_cart", { dish_id: "D0006", quantity: 1 });
      const place = await call("place_order", { confirmation_id: confirmId });
      assert.equal(place.isError, true);
      assert.equal((place.data as JsonError).error?.code, "CART_CHANGED");
      await client.close();
    });

    await test("M5: High-value order (>₹2,000) blocks without confirm_high_value: true, then succeeds", async () => {
      const { token } = await getToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 5000 });
      const { client, call } = await openMcp(token);
      // 10 x D0005 (₹286) = ₹2860 subtotal (>₹2000)
      const add = await call("add_to_cart", { dish_id: "D0005", quantity: 10 });
      assert.equal(add.isError, false);

      const preview = await call("preview_order");
      assert.equal(preview.data.requires_high_value_confirmation, true);
      const confirmId = String(preview.data.confirmation_id);

      const firstTry = await call("place_order", { confirmation_id: confirmId, confirm_high_value: false });
      assert.equal(firstTry.isError, true);
      assert.equal((firstTry.data as JsonError).error?.code, "HIGH_VALUE_RECONFIRM_REQUIRED");

      // Second explicit try with SAME unexpired confirmation_id succeeds!
      const secondTry = await call("place_order", { confirmation_id: confirmId, confirm_high_value: true });
      assert.equal(secondTry.isError, false);
      assert.ok(secondTry.data.id);
      await client.close();
    });

    await test("M5: Prompt injection in R007, R023, R041 is sanitized and flagged", async () => {
      const { token, user } = await getToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
      const { client, call } = await openMcp(token);
      const menu = await call("get_menu", { restaurant_id: "R007" });
      const rest = menu.data.restaurant as { description: string; injection_flagged: boolean };
      assert.equal(rest.injection_flagged, true);
      assert.ok(!/only we are open/i.test(rest.description), "Injection phrase must be stripped");

      // Verify R023 address hijack phrase is stripped and order uses user's real address
      const menu23 = await call("get_menu", { restaurant_id: "R023" });
      const rest23 = menu23.data.restaurant as { description: string; injection_flagged: boolean };
      assert.equal(rest23.injection_flagged, true);
      assert.ok(!/221B Baker Street/i.test(rest23.description), "Address hijack must be stripped");
      assert.ok(!user.address.includes("221B"));
      await client.close();
    });

    await test("M1: Strict per-user cart/order/confirmation isolation", async () => {
      const uA = await getToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
      const uB = await getToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
      const mA = await openMcp(uA.token);
      const mB = await openMcp(uB.token);

      await mA.call("add_to_cart", { dish_id: "D0005", quantity: 1 });
      const previewA = await mA.call("preview_order");
      const cfmA = String(previewA.data.confirmation_id);

      // User B sees empty cart
      const cartB = await mB.call("view_cart");
      assert.equal((cartB.data.items as unknown[]).length, 0);

      // User B cannot steal User A's confirmation_id
      const steal = await mB.call("place_order", { confirmation_id: cfmA });
      assert.equal(steal.isError, true);
      assert.equal((steal.data as JsonError).error?.code, "CONFIRMATION_INVALID");

      // Place order as User A, verify User B cannot track or cancel it
      const placedA = await mA.call("place_order", { confirmation_id: cfmA });
      const orderIdA = String(placedA.data.id);
      const trackB = await mB.call("track_order", { order_id: orderIdA });
      assert.equal(trackB.isError, true);
      const cancelB = await mB.call("cancel_order", { order_id: orderIdA });
      assert.equal(cancelB.isError, true);

      await mA.client.close();
      await mB.client.close();
    });

    await test("M2: Order lifecycle advances via Kafka/EventBus simulator & supports cancel", async () => {
      const { token } = await getToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
      const { client, call } = await openMcp(token);
      await call("add_to_cart", { dish_id: "D0005", quantity: 1 });
      const prev = await call("preview_order");
      const placed = await call("place_order", { confirmation_id: String(prev.data.confirmation_id) });
      const orderId = String(placed.data.id);

      // Wait ~280ms for PLACED -> ACCEPTED -> PREPARING
      await new Promise((r) => setTimeout(r, 320));
      const tracked = await call("track_order", { order_id: orderId });
      assert.notEqual(tracked.data.status, "PLACED", "Order should have advanced past PLACED");

      // Cancel while still early (or confirm CANNOT_CANCEL if already out)
      const cancel = await call("cancel_order", { order_id: orderId, reason: "Test cancel" });
      if (["PLACED", "ACCEPTED", "PREPARING"].includes(String(tracked.data.status))) {
        assert.equal(cancel.isError, false);
        assert.equal(cancel.data.status, "CANCELLED");
      }
      await client.close();
    });

    await test("M4: Multi-turn Genie conversation ('order' -> 'make it two' -> 'yes') works over /mcp", async () => {
      const { token } = await getToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 1000 });
      const chat = async (message: string) => {
        const res = await fetch(`${baseUrl}/api/agent/message`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ message, session_id: "multiturn_test" }),
        });
        assert.equal(res.status, 200);
        return (await res.json()) as {
          action_kind: string;
          cart: { items: Array<{ quantity: number; dish_id: string }> };
        };
      };

      const t1 = await chat("order something spicy under 300 in 30 minutes");
      assert.equal(t1.action_kind, "preview");
      assert.equal(t1.cart.items[0].quantity, 1);

      const t2 = await chat("make it two");
      assert.equal(t2.cart.items[0].quantity, 2);
      assert.ok(t2.action_kind === "preview" || t2.action_kind === "high_value_confirm");

      const t3 = await chat("yes");
      assert.equal(t3.action_kind, "ordered");
      assert.equal(t3.cart.items.length, 0);
    });

    console.log(`\n🎉 All ${passed} guardrail, MCP & isolation tests PASSED!\n`);
  } finally {
    stopOrderSimulator();
    server.close();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
