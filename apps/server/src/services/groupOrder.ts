import crypto from "node:crypto";
import {
  calculateDeliveryFee,
  calculateTaxes,
  evaluateDishGuardrails,
  type CartItem,
  type Diet,
  type GroupOrderRoom,
  type UserProfile,
} from "@twiggy/shared";
import { getDb } from "../db/index.js";
import { DomainError } from "./commerce.js";

const DIET_STRICTNESS: Record<Diet, number> = {
  jain: 4,
  veg: 3,
  eggetarian: 2,
  nonveg: 1,
};

function stricterDiet(a: Diet, b: Diet): Diet {
  return DIET_STRICTNESS[a] >= DIET_STRICTNESS[b] ? a : b;
}

function recomputeGroupTotals(room: GroupOrderRoom): GroupOrderRoom {
  const subtotal = room.items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);
  const delivery_fee = subtotal === 0 ? 0 : calculateDeliveryFee(3.5, subtotal);
  const taxes = calculateTaxes(subtotal);
  return {
    ...room,
    subtotal,
    delivery_fee,
    taxes,
    total: subtotal + delivery_fee + taxes,
    updated_at: new Date().toISOString(),
  };
}

export async function createGroupOrder(host: UserProfile): Promise<GroupOrderRoom> {
  const code = crypto.randomBytes(3).toString("hex").toUpperCase();
  const now = new Date().toISOString();
  const room: GroupOrderRoom = {
    code,
    host_user_id: host.id,
    host_name: host.name,
    restaurant_id: null,
    restaurant_name: null,
    city: host.city,
    diet_policy: host.diet,
    allergen_policy: [...host.allergens],
    members: [{ user_id: host.id, name: host.name, joined_at: now }],
    items: [],
    subtotal: 0,
    delivery_fee: 0,
    taxes: 0,
    total: 0,
    status: "OPEN",
    created_at: now,
    updated_at: now,
  };
  return getDb().saveGroupOrder(room);
}

export async function joinGroupOrder(code: string, user: UserProfile): Promise<GroupOrderRoom> {
  const db = getDb();
  const room = await db.getGroupOrder(code);
  if (!room) throw new DomainError(404, "NOT_FOUND", `Group order ${code} not found.`);

  if (!room.members.some((m) => m.user_id === user.id)) {
    room.members.push({
      user_id: user.id,
      name: user.name,
      joined_at: new Date().toISOString(),
    });
    // Combine policies so group remains safe for the strictest member!
    room.diet_policy = stricterDiet(room.diet_policy, user.diet);
    room.allergen_policy = [...new Set([...room.allergen_policy, ...user.allergens])];
    await db.saveGroupOrder(room);
  }
  return room;
}

export async function addGroupOrderItem(
  code: string,
  user: UserProfile,
  dishId: string,
  quantity = 1
): Promise<GroupOrderRoom> {
  const db = getDb();
  const room = await joinGroupOrder(code, user);
  if (room.status !== "OPEN") {
    throw new DomainError(409, "VALIDATION_ERROR", `Group order ${code} is already ${room.status}.`);
  }

  const dish = await db.getDishById(dishId.trim().toUpperCase());
  if (!dish) throw new DomainError(404, "NOT_FOUND", `Dish ${dishId} not found.`);
  const restaurant = await db.getRestaurantById(dish.restaurant_id);
  if (!restaurant) throw new DomainError(404, "NOT_FOUND", `Restaurant ${dish.restaurant_id} not found.`);

  // Enforce combined group safety policy (user + strictest group diet/allergens)
  const effectivePolicy = {
    diet: stricterDiet(user.diet, room.diet_policy),
    allergens: [...new Set([...user.allergens, ...room.allergen_policy])],
  };
  const check = evaluateDishGuardrails(effectivePolicy, restaurant, dish);
  if (!check.allowed) {
    throw new DomainError(
      check.code === "RESTAURANT_CLOSED" ? 409 : 422,
      check.code ?? "DIET_VIOLATION",
      `Blocked by group safety policy: ${check.reasons.join(" ")}`
    );
  }

  if (room.restaurant_id && room.restaurant_id !== restaurant.id && room.items.length > 0) {
    throw new DomainError(
      409,
      "MULTI_RESTAURANT_CONFLICT",
      `Group cart is locked to ${room.restaurant_name} (${room.restaurant_id}).`
    );
  }

  room.restaurant_id = restaurant.id;
  room.restaurant_name = restaurant.name;

  const existing = room.items.find(
    (i) => i.dish_id === dish.id && i.added_by === user.name
  );
  if (existing) {
    existing.quantity += quantity;
    existing.line_total = existing.quantity * existing.unit_price;
  } else {
    const item: CartItem = {
      dish_id: dish.id,
      dish_name: dish.name,
      restaurant_id: restaurant.id,
      restaurant_name: restaurant.name,
      unit_price: dish.price,
      quantity,
      line_total: dish.price * quantity,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: dish.allergens,
      prep_minutes: dish.prep_minutes,
      added_by: user.name,
    };
    room.items.push(item);
  }

  const updated = recomputeGroupTotals(room);
  return db.saveGroupOrder(updated);
}
