import { ORDER_LIFECYCLE, type OrderStatus } from "@twiggy/shared";
import { config } from "../config.js";
import { getDb } from "../db/index.js";
import { getEventBus, TOPICS } from "../infra/kafka.js";
import { logger } from "../infra/logger.js";
import { getRedis } from "../infra/redis.js";

const STATUS_NOTES: Record<OrderStatus, string> = {
  PLACED: "Order received by Twiggy.",
  ACCEPTED: "Restaurant accepted your order and started prep.",
  PREPARING: "Chef is freshly preparing your dishes.",
  OUT_FOR_DELIVERY: "Delivery partner picked up your order and is on the way.",
  DELIVERED: "Delivered! Enjoy your meal.",
  CANCELLED: "Order cancelled.",
};

const activeTimers = new Map<string, NodeJS.Timeout>();

function scheduleNextStep(orderId: string) {
  if (activeTimers.has(orderId)) return;

  const timer = setTimeout(async () => {
    activeTimers.delete(orderId);
    try {
      const db = getDb();
      const order = await db.getOrderById(orderId);
      if (!order || order.status === "CANCELLED" || order.status === "DELIVERED") {
        return;
      }

      const currentIdx = ORDER_LIFECYCLE.indexOf(order.status);
      if (currentIdx === -1 || currentIdx >= ORDER_LIFECYCLE.length - 1) return;

      const nextStatus = ORDER_LIFECYCLE[currentIdx + 1];
      const now = new Date().toISOString();
      const updated = await db.updateOrder({
        ...order,
        status: nextStatus,
        history: [
          ...order.history,
          { status: nextStatus, timestamp: now, note: STATUS_NOTES[nextStatus] },
        ],
        updated_at: now,
      });

      const redis = getRedis();
      await redis.publish(`orders:user:${updated.user_id}`, JSON.stringify(updated));
      await redis.publish(`orders:${updated.id}`, JSON.stringify(updated));

      await getEventBus().publish(
        TOPICS.ORDERS,
        `order.${nextStatus.toLowerCase()}`,
        updated.id,
        {
          order_id: updated.id,
          user_id: updated.user_id,
          status: nextStatus,
        }
      );

      logger.debug("Order lifecycle advanced", { order_id: updated.id, status: nextStatus });

      if (nextStatus !== "DELIVERED") {
        scheduleNextStep(updated.id);
      }
    } catch (err) {
      logger.error("Order simulator error", {
        order_id: orderId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }, config.simulatorStepMs);

  timer.unref();
  activeTimers.set(orderId, timer);
}

export async function startOrderSimulator(): Promise<void> {
  if (!config.simulatorEnabled) {
    logger.info("Order simulator disabled by config");
    return;
  }

  await getEventBus().subscribe(TOPICS.ORDERS, "twiggy-order-simulator", async (event) => {
    const orderId = String(event.payload.order_id ?? "");
    if (!orderId) return;

    if (event.type === "order.placed") {
      scheduleNextStep(orderId);
    } else if (event.type === "order.cancelled") {
      const existing = activeTimers.get(orderId);
      if (existing) {
        clearTimeout(existing);
        activeTimers.delete(orderId);
      }
    }
  });

  logger.info("Order lifecycle simulator subscribed to Kafka/EventBus", {
    topic: TOPICS.ORDERS,
    step_ms: config.simulatorStepMs,
  });
}

export function stopOrderSimulator(): void {
  for (const timer of activeTimers.values()) clearTimeout(timer);
  activeTimers.clear();
}
