import { Router, type Response } from "express";
import { requireAuth } from "../auth/jwt.js";
import { getRedis } from "../infra/redis.js";
import {
  addToCart,
  cancelOrder,
  clearCart,
  DomainError,
  getMenu,
  listOrders,
  placeOrder,
  previewOrder,
  removeFromCart,
  searchRestaurants,
  trackOrder,
  updateCartItem,
  viewCart,
} from "../services/commerce.js";
import { getUserPreferenceMemory } from "../services/memory.js";

export const commerceRouter = Router();

function sendError(res: Response, err: unknown) {
  if (err instanceof DomainError) {
    res.status(err.status).json({ error: err.shape });
    return;
  }
  res.status(500).json({
    error: {
      code: "INTERNAL_ERROR",
      message: err instanceof Error ? err.message : String(err),
    },
  });
}

commerceRouter.use(requireAuth);

commerceRouter.get("/restaurants", async (req, res) => {
  try {
    const q = req.query;
    const result = await searchRestaurants(req.user!, {
      query: typeof q.query === "string" ? q.query : undefined,
      city: typeof q.city === "string" ? q.city : undefined,
      cuisine: typeof q.cuisine === "string" ? q.cuisine : undefined,
      veg_only: q.veg_only === "true",
      jain_only: q.jain_only === "true",
      open_only: q.open_only === "true",
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_rating: q.min_rating ? Number(q.min_rating) : undefined,
      max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      limit: q.limit ? Number(q.limit) : 20,
    });
    res.json(result);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.get("/restaurants/:id/menu", async (req, res) => {
  try {
    const q = req.query;
    const result = await getMenu(req.user!, req.params.id, {
      query: typeof q.query === "string" ? q.query : undefined,
      veg_only: q.veg_only === "true",
      jain_only: q.jain_only === "true",
      safe_only: q.safe_only === "true",
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
    });
    res.json(result);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.get("/cart", async (req, res) => {
  try {
    res.json(await viewCart(req.user!));
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.post("/cart/items", async (req, res) => {
  try {
    const { dish_id, quantity } = req.body ?? {};
    const cart = await addToCart(req.user!, String(dish_id ?? ""), Number(quantity ?? 1));
    res.json(cart);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.patch("/cart/items/:dishId", async (req, res) => {
  try {
    const qty = Number(req.body?.quantity ?? 1);
    const cart = await updateCartItem(req.user!, req.params.dishId, qty);
    res.json(cart);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.delete("/cart/items/:dishId", async (req, res) => {
  try {
    res.json(await removeFromCart(req.user!, req.params.dishId));
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.delete("/cart", async (req, res) => {
  try {
    res.json(await clearCart(req.user!));
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.post("/orders/preview", async (req, res) => {
  try {
    res.json(await previewOrder(req.user!));
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.post("/orders", async (req, res) => {
  try {
    const { confirmation_id, confirm_high_value } = req.body ?? {};
    const order = await placeOrder(
      req.user!,
      String(confirmation_id ?? ""),
      Boolean(confirm_high_value)
    );
    res.status(201).json(order);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.get("/orders", async (req, res) => {
  try {
    const [orders, memory] = await Promise.all([
      listOrders(req.user!),
      getUserPreferenceMemory(req.user!),
    ]);
    res.json({ orders, preference_memory: memory });
  } catch (err) {
    sendError(res, err);
  }
});

// G3: Live SSE order updates backed by Redis Pub/Sub!
commerceRouter.get("/orders/stream", async (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const redis = getRedis();
  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  send("connected", { user_id: req.user!.id, redis_mode: redis.mode });

  const unsubscribe = redis.subscribe(`orders:user:${req.user!.id}`, (message) => {
    try {
      send("order_update", JSON.parse(message));
    } catch {
      // Ignore malformed pubsub payload
    }
  });

  const keepAlive = setInterval(() => {
    res.write(": ping\n\n");
  }, 15000);

  req.on("close", () => {
    clearInterval(keepAlive);
    unsubscribe();
  });
});

commerceRouter.get("/orders/:id", async (req, res) => {
  try {
    res.json(await trackOrder(req.user!, req.params.id));
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.post("/orders/:id/cancel", async (req, res) => {
  try {
    const reason = typeof req.body?.reason === "string" ? req.body.reason : undefined;
    res.json(await cancelOrder(req.user!, req.params.id, reason));
  } catch (err) {
    sendError(res, err);
  }
});
