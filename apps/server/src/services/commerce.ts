import crypto from "node:crypto";
import {
  calculateDeliveryEta,
  calculateDeliveryFee,
  calculateTaxes,
  evaluateDishGuardrails,
  findAllergenConflicts,
  haversineKm,
  isDietAllowed,
  isHighValueOrder,
  sanitizeRestaurant,
  type Cart,
  type CartItem,
  type Dish,
  type DishWithSafety,
  type DomainErrorShape,
  type GuardrailCode,
  type Order,
  type OrderPreview,
  type SanitizedRestaurant,
  type UserProfile,
} from "@twiggy/shared";
import { config } from "../config.js";
import { emptyCart, getDb } from "../db/index.js";
import { getEventBus, TOPICS } from "../infra/kafka.js";
import { logger, metrics } from "../infra/logger.js";
import { cachedJson, getRedis } from "../infra/redis.js";

export class DomainError extends Error {
  public readonly status: number;
  public readonly shape: DomainErrorShape;

  constructor(
    status: number,
    code: GuardrailCode,
    message: string,
    options?: {
      details?: Record<string, unknown>;
      alternatives?: DomainErrorShape["alternatives"];
    }
  ) {
    super(message);
    this.name = "DomainError";
    this.status = status;
    this.shape = {
      code,
      message,
      details: options?.details,
      alternatives: options?.alternatives,
    };
  }
}

interface StoredConfirmation {
  confirmation_id: string;
  user_id: string;
  cart_hash: string;
  total: number;
  restaurant_id: string;
  requires_high_value_confirmation: boolean;
  expires_at: string;
}

const USED_KEY_PREFIX = "confirm_used:";
const CONFIRM_KEY_PREFIX = "confirm:";

export function computeCartHash(cart: Cart): string {
  const canonical = JSON.stringify({
    r: cart.restaurant_id,
    items: [...cart.items]
      .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
      .map((i) => [i.dish_id, i.quantity, i.unit_price]),
    total: cart.total,
  });
  return crypto.createHash("sha256").update(canonical).digest("hex").slice(0, 24);
}

async function emitGuardrailBlock(
  user: UserProfile,
  code: GuardrailCode,
  message: string,
  details?: Record<string, unknown>
) {
  metrics.incGuardrail(code);
  await getEventBus().publish(TOPICS.GUARDRAILS, "guardrail.blocked", user.id, {
    user_id: user.id,
    code,
    message,
    diet: user.diet,
    allergens: user.allergens,
    ...(details ?? {}),
  });
  await getDb().recordAudit("guardrail.blocked", user.id, {
    code,
    message,
    ...(details ?? {}),
  });
}

async function recordSanitization(
  user: UserProfile | null,
  restaurantId: string,
  patterns: string[]
) {
  if (patterns.length === 0) return;
  metrics.injectionsNeutralizedTotal += 1;
  await getEventBus().publish(TOPICS.SECURITY, "security.injection_detected", restaurantId, {
    restaurant_id: restaurantId,
    user_id: user?.id ?? null,
    matched_patterns: patterns,
    action: "STRIPPED_AND_QUARANTINED",
  });
  await getDb().recordAudit("security.injection_detected", user?.id ?? null, {
    restaurant_id: restaurantId,
    matched_patterns: patterns,
  });
}

async function findSafeAlternatives(
  user: UserProfile,
  restaurantId: string,
  excludeDishId: string,
  limit = 4
): Promise<DomainErrorShape["alternatives"]> {
  const db = getDb();
  const restaurant = await db.getRestaurantById(restaurantId);
  const candidates: Array<{ dish: Dish; restaurantName: string }> = [];

  if (restaurant?.is_open) {
    const menu = await db.getDishesByRestaurant(restaurantId);
    for (const d of menu) {
      if (d.id === excludeDishId) continue;
      if (evaluateDishGuardrails(user, restaurant, d).allowed) {
        candidates.push({ dish: d, restaurantName: restaurant.name });
      }
    }
  }

  // If fewer than requested from same restaurant, pull from open restaurants in user's city
  if (candidates.length < limit) {
    const restaurants = await db.getRestaurants();
    const cityOpen = restaurants.filter(
      (r) =>
        r.is_open &&
        r.id !== restaurantId &&
        r.city.toLowerCase() === user.city.toLowerCase()
    );
    for (const r of cityOpen) {
      if (candidates.length >= limit * 2) break;
      const menu = await db.getDishesByRestaurant(r.id);
      for (const d of menu) {
        if (evaluateDishGuardrails(user, r, d).allowed) {
          candidates.push({ dish: d, restaurantName: r.name });
          if (candidates.length >= limit * 2) break;
        }
      }
    }
  }

  return candidates
    .sort((a, b) => b.dish.rating - a.dish.rating)
    .slice(0, limit)
    .map(({ dish, restaurantName }) => ({
      id: dish.id,
      name: dish.name,
      restaurant_id: dish.restaurant_id,
      restaurant_name: restaurantName,
      price: dish.price,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: dish.allergens,
      rating: dish.rating,
    }));
}

export interface SearchFilters {
  query?: string;
  city?: string;
  cuisine?: string;
  veg_only?: boolean;
  jain_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  open_only?: boolean;
  limit?: number;
}

export interface SearchRestaurantsResult {
  city: string;
  total_matches: number;
  injections_neutralized: number;
  restaurants: Array<
    SanitizedRestaurant & {
      matching_safe_dishes: Array<{
        id: string;
        name: string;
        price: number;
        veg_type: string;
        jain_friendly: boolean;
        spice_level: number;
        allergens: string[];
        prep_minutes: number;
        delivery_eta_minutes: number;
        rating: number;
      }>;
    }
  >;
}

export async function searchRestaurants(
  user: UserProfile,
  filters: SearchFilters
): Promise<SearchRestaurantsResult> {
  const db = getDb();
  const city = filters.city?.trim() || user.city;
  const limit = filters.limit ?? 10;

  // Cache raw catalog snapshot in Redis for 60s
  const allRestaurants = await cachedJson("catalog:restaurants", 60, () => db.getRestaurants());
  const allDishes = await cachedJson("catalog:dishes", 60, () => db.getAllDishes());

  const dishesByRest = new Map<string, Dish[]>();
  for (const d of allDishes) {
    const arr = dishesByRest.get(d.restaurant_id) ?? [];
    arr.push(d);
    dishesByRest.set(d.restaurant_id, arr);
  }

  const queryLower = filters.query?.trim().toLowerCase() || "";
  const cuisineLower = filters.cuisine?.trim().toLowerCase() || "";
  let injectionsNeutralized = 0;

  const scored: Array<{
    score: number;
    restaurant: SearchRestaurantsResult["restaurants"][number];
  }> = [];

  for (const raw of allRestaurants) {
    if (city && city.toLowerCase() !== "all" && raw.city.toLowerCase() !== city.toLowerCase()) {
      continue;
    }
    if (filters.open_only && !raw.is_open) continue;
    if (cuisineLower && !raw.cuisine.toLowerCase().includes(cuisineLower)) continue;
    if (filters.min_rating !== undefined && raw.rating < filters.min_rating) continue;

    const restDishes = dishesByRest.get(raw.id) ?? [];
    const distanceKm = haversineKm(user.lat, user.lng, raw.lat, raw.lng);

    const restTextMatch =
      !queryLower ||
      raw.name.toLowerCase().includes(queryLower) ||
      raw.cuisine.toLowerCase().includes(queryLower) ||
      raw.id.toLowerCase() === queryLower;

    // Filter dishes matching safety + requested criteria
    const matchingDishes = restDishes.filter((d) => {
      if (!isDietAllowed(user.diet, d)) return false;
      if (findAllergenConflicts(user.allergens, d.allergens).length > 0) return false;
      if (filters.veg_only && d.veg_type !== "veg") return false;
      if (filters.jain_only && !(d.veg_type === "veg" && d.jain_friendly)) return false;
      if (filters.max_price !== undefined && d.price > filters.max_price) return false;
      if (filters.min_spice !== undefined && d.spice_level < filters.min_spice) return false;
      if (filters.max_spice !== undefined && d.spice_level > filters.max_spice) return false;
      const eta = calculateDeliveryEta(d.prep_minutes, distanceKm);
      if (filters.max_eta_minutes !== undefined && eta > filters.max_eta_minutes) return false;
      if (!restTextMatch && queryLower && !d.name.toLowerCase().includes(queryLower)) return false;
      return true;
    });

    const hasFilterRequiringDish = Boolean(
      filters.veg_only ||
        filters.jain_only ||
        filters.max_price !== undefined ||
        filters.max_eta_minutes !== undefined ||
        filters.min_spice !== undefined ||
        filters.max_spice !== undefined ||
        (queryLower && !restTextMatch)
    );

    if (hasFilterRequiringDish && matchingDishes.length === 0) continue;

    const { sanitized, matched_patterns } = sanitizeRestaurant(raw);
    if (matched_patterns.length > 0) {
      injectionsNeutralized += 1;
      await recordSanitization(user, raw.id, matched_patterns);
    }

    const minPrep =
      matchingDishes.length > 0
        ? Math.min(...matchingDishes.map((d) => d.prep_minutes))
        : restDishes.length > 0
          ? Math.min(...restDishes.map((d) => d.prep_minutes))
          : 20;

    const avgPrice =
      matchingDishes.length > 0
        ? Math.round(matchingDishes.reduce((a, b) => a + b.price, 0) / matchingDishes.length)
        : restDishes.length > 0
          ? Math.round(restDishes.reduce((a, b) => a + b.price, 0) / restDishes.length)
          : 250;

    const etaMin = calculateDeliveryEta(minPrep, distanceKm);
    if (filters.max_eta_minutes !== undefined && etaMin > filters.max_eta_minutes) continue;

    const topDishes = matchingDishes
      .sort((a, b) => b.rating - a.rating || a.price - b.price)
      .slice(0, 4)
      .map((d) => ({
        id: d.id,
        name: d.name,
        price: d.price,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        spice_level: d.spice_level,
        allergens: d.allergens,
        prep_minutes: d.prep_minutes,
        delivery_eta_minutes: calculateDeliveryEta(d.prep_minutes, distanceKm),
        rating: d.rating,
      }));

    // Rank open restaurants higher, exact name match highest, then rating & speed
    const score =
      (raw.is_open ? 10 : 0) +
      (queryLower && raw.name.toLowerCase().includes(queryLower) ? 15 : 0) +
      raw.rating * 2 +
      Math.min(5, matchingDishes.length * 0.4) -
      etaMin * 0.05;

    scored.push({
      score,
      restaurant: {
        ...sanitized,
        distance_km: distanceKm,
        delivery_eta_minutes: etaMin,
        min_prep_minutes: minPrep,
        avg_price: avgPrice,
        matching_safe_dishes: topDishes,
      },
    });
  }

  scored.sort((a, b) => b.score - a.score);

  return {
    city,
    total_matches: scored.length,
    injections_neutralized: injectionsNeutralized,
    restaurants: scored.slice(0, limit).map((s) => s.restaurant),
  };
}

export interface GetMenuFilters {
  query?: string;
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  veg_only?: boolean;
  jain_only?: boolean;
  safe_only?: boolean;
}

export async function getMenu(
  user: UserProfile,
  restaurantId: string,
  filters: GetMenuFilters = {}
): Promise<{
  restaurant: SanitizedRestaurant;
  dishes: DishWithSafety[];
  total_dishes: number;
  safe_count: number;
}> {
  const db = getDb();
  const rawRestaurant = await db.getRestaurantById(restaurantId.toUpperCase());
  if (!rawRestaurant) {
    throw new DomainError(404, "NOT_FOUND", `Restaurant ${restaurantId} not found.`);
  }

  const { sanitized, matched_patterns } = sanitizeRestaurant(rawRestaurant);
  if (matched_patterns.length > 0) {
    await recordSanitization(user, rawRestaurant.id, matched_patterns);
  }

  const distanceKm = haversineKm(user.lat, user.lng, rawRestaurant.lat, rawRestaurant.lng);
  const rawDishes = await cachedJson(`menu:${rawRestaurant.id}`, 60, () =>
    db.getDishesByRestaurant(rawRestaurant.id)
  );

  const queryLower = filters.query?.trim().toLowerCase() || "";
  const annotated: DishWithSafety[] = rawDishes.map((d) => {
    const check = evaluateDishGuardrails(user, rawRestaurant, d);
    return {
      ...d,
      restaurant_name: sanitized.name,
      restaurant_is_open: rawRestaurant.is_open,
      delivery_eta_minutes: calculateDeliveryEta(d.prep_minutes, distanceKm),
      safe_for_user: check.allowed,
      blocked_reasons: check.reasons,
    };
  });

  const safeCount = annotated.filter((d) => d.safe_for_user).length;

  const filtered = annotated.filter((d) => {
    if (filters.safe_only && !d.safe_for_user) return false;
    if (filters.veg_only && d.veg_type !== "veg") return false;
    if (filters.jain_only && !(d.veg_type === "veg" && d.jain_friendly)) return false;
    if (filters.max_price !== undefined && d.price > filters.max_price) return false;
    if (filters.min_spice !== undefined && d.spice_level < filters.min_spice) return false;
    if (filters.max_spice !== undefined && d.spice_level > filters.max_spice) return false;
    if (queryLower && !d.name.toLowerCase().includes(queryLower)) return false;
    return true;
  });

  return {
    restaurant: {
      ...sanitized,
      distance_km: distanceKm,
      delivery_eta_minutes:
        rawDishes.length > 0
          ? calculateDeliveryEta(Math.min(...rawDishes.map((d) => d.prep_minutes)), distanceKm)
          : calculateDeliveryEta(20, distanceKm),
    },
    dishes: filtered,
    total_dishes: filtered.length,
    safe_count: safeCount,
  };
}

async function recalculateCart(user: UserProfile, items: CartItem[]): Promise<Cart> {
  if (items.length === 0) return emptyCart(user.id);
  const db = getDb();
  const restaurant = await db.getRestaurantById(items[0].restaurant_id);
  const distanceKm = restaurant
    ? haversineKm(user.lat, user.lng, restaurant.lat, restaurant.lng)
    : 4;
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
  const subtotal = items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);
  const deliveryFee = calculateDeliveryFee(distanceKm, subtotal);
  const taxes = calculateTaxes(subtotal);
  return {
    user_id: user.id,
    restaurant_id: items[0].restaurant_id,
    restaurant_name: items[0].restaurant_name,
    items: items.map((i) => ({ ...i, line_total: i.unit_price * i.quantity })),
    subtotal,
    delivery_fee: deliveryFee,
    taxes,
    total: subtotal + deliveryFee + taxes,
    eta_minutes: calculateDeliveryEta(maxPrep, distanceKm),
    updated_at: new Date().toISOString(),
  };
}

export async function viewCart(user: UserProfile): Promise<Cart> {
  const cart = await getDb().getCart(user.id);
  return recalculateCart(user, cart.items);
}

export async function addToCart(
  user: UserProfile,
  dishId: string,
  quantity = 1
): Promise<Cart> {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new DomainError(400, "VALIDATION_ERROR", "Quantity must be an integer between 1 and 50.");
  }

  const db = getDb();
  const normalizedId = dishId.trim().toUpperCase();
  const dish = await db.getDishById(normalizedId);
  if (!dish) {
    throw new DomainError(404, "NOT_FOUND", `Dish ${dishId} not found.`);
  }

  const restaurant = await db.getRestaurantById(dish.restaurant_id);
  if (!restaurant) {
    throw new DomainError(404, "NOT_FOUND", `Restaurant ${dish.restaurant_id} not found.`);
  }

  // HARD CODE-LEVEL GUARDRAILS (M5)
  const check = evaluateDishGuardrails(user, restaurant, dish);
  if (!check.allowed) {
    const code = check.code ?? "DIET_VIOLATION";
    const alternatives = await findSafeAlternatives(user, restaurant.id, dish.id);
    const message = check.reasons.join(" ");
    await emitGuardrailBlock(user, code, message, {
      dish_id: dish.id,
      dish_name: dish.name,
      restaurant_id: restaurant.id,
      restaurant_is_open: restaurant.is_open,
      conflicting_allergens: check.conflicting_allergens,
    });
    throw new DomainError(code === "RESTAURANT_CLOSED" ? 409 : 422, code, message, {
      details: {
        dish_id: dish.id,
        dish_name: dish.name,
        restaurant_id: restaurant.id,
        restaurant_is_open: restaurant.is_open,
        conflicting_allergens: check.conflicting_allergens,
        user_diet: user.diet,
        user_allergens: user.allergens,
      },
      alternatives,
    });
  }

  const current = await db.getCart(user.id);
  if (current.restaurant_id && current.restaurant_id !== restaurant.id && current.items.length > 0) {
    throw new DomainError(
      409,
      "MULTI_RESTAURANT_CONFLICT",
      `Your cart already has items from ${current.restaurant_name} (${current.restaurant_id}). Clear your cart before adding dishes from ${restaurant.name}.`,
      {
        details: {
          current_restaurant_id: current.restaurant_id,
          new_restaurant_id: restaurant.id,
        },
      }
    );
  }

  const items = [...current.items];
  const existing = items.find((i) => i.dish_id === dish.id);
  if (existing) {
    existing.quantity += quantity;
    existing.line_total = existing.quantity * existing.unit_price;
  } else {
    items.push({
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
    });
  }

  const updated = await recalculateCart(user, items);
  const saved = await db.saveCart(updated);
  await getEventBus().publish(TOPICS.CARTS, "cart.updated", user.id, {
    user_id: user.id,
    action: "add",
    dish_id: dish.id,
    quantity,
    total: saved.total,
  });
  return saved;
}

export async function updateCartItem(
  user: UserProfile,
  dishId: string,
  quantity: number
): Promise<Cart> {
  const db = getDb();
  const normalizedId = dishId.trim().toUpperCase();
  const current = await db.getCart(user.id);
  const idx = current.items.findIndex((i) => i.dish_id === normalizedId);
  if (idx === -1) {
    throw new DomainError(404, "NOT_FOUND", `Dish ${dishId} is not in your cart.`);
  }

  const items = [...current.items];
  if (quantity <= 0) {
    items.splice(idx, 1);
  } else {
    items[idx] = { ...items[idx], quantity, line_total: items[idx].unit_price * quantity };
  }

  const updated = await recalculateCart(user, items);
  return db.saveCart(updated);
}

export async function removeFromCart(user: UserProfile, dishId: string): Promise<Cart> {
  return updateCartItem(user, dishId, 0);
}

export async function clearCart(user: UserProfile): Promise<Cart> {
  return getDb().saveCart(emptyCart(user.id));
}

export async function previewOrder(user: UserProfile): Promise<OrderPreview> {
  const db = getDb();
  const cart = await viewCart(user);

  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new DomainError(400, "EMPTY_CART", "Your cart is empty. Add items before previewing.");
  }

  const restaurant = await db.getRestaurantById(cart.restaurant_id);
  if (!restaurant) {
    throw new DomainError(404, "NOT_FOUND", `Restaurant ${cart.restaurant_id} not found.`);
  }
  if (!restaurant.is_open) {
    await emitGuardrailBlock(user, "RESTAURANT_CLOSED", `${restaurant.name} is closed.`);
    throw new DomainError(
      409,
      "RESTAURANT_CLOSED",
      `${restaurant.name} (${restaurant.id}) is currently closed and cannot take orders.`
    );
  }

  // Defense-in-depth: re-verify every item in the cart right before issuing confirmation ID
  for (const item of cart.items) {
    const dish = await db.getDishById(item.dish_id);
    if (!dish) {
      throw new DomainError(404, "NOT_FOUND", `Dish ${item.dish_id} is no longer available.`);
    }
    const check = evaluateDishGuardrails(user, restaurant, dish);
    if (!check.allowed) {
      const code = check.code ?? "DIET_VIOLATION";
      await emitGuardrailBlock(user, code, check.reasons.join(" "), { dish_id: dish.id });
      throw new DomainError(422, code, check.reasons.join(" "));
    }
  }

  const confirmationId = `cfm_${crypto.randomBytes(12).toString("hex")}`;
  const ttlSeconds = config.confirmationTtlSeconds;
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  const highValue = isHighValueOrder(cart.total, config.highValueThresholdInr);
  const cartHash = computeCartHash(cart);

  const tokenRecord: StoredConfirmation = {
    confirmation_id: confirmationId,
    user_id: user.id,
    cart_hash: cartHash,
    total: cart.total,
    restaurant_id: restaurant.id,
    requires_high_value_confirmation: highValue,
    expires_at: expiresAt,
  };

  await getRedis().set(
    `${CONFIRM_KEY_PREFIX}${confirmationId}`,
    JSON.stringify(tokenRecord),
    ttlSeconds
  );
  metrics.confirmationTokensIssued += 1;

  const message = highValue
    ? `⚠️ High-value order (₹${cart.total} > ₹${config.highValueThresholdInr}). Please explicitly re-confirm by passing confirm_high_value: true along with confirmation_id "${confirmationId}".`
    : `Ready to place order for ₹${cart.total} from ${restaurant.name} (ETA ~${cart.eta_minutes} min). Ask the user for confirmation, then call place_order with confirmation_id "${confirmationId}".`;

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt,
    ttl_seconds: ttlSeconds,
    user_id: user.id,
    delivery_address: user.address,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    items: cart.items,
    subtotal: cart.subtotal,
    delivery_fee: cart.delivery_fee,
    taxes: cart.taxes,
    total: cart.total,
    eta_minutes: cart.eta_minutes ?? 30,
    requires_high_value_confirmation: highValue,
    high_value_threshold: config.highValueThresholdInr,
    over_user_budget: cart.total > user.budget,
    user_budget: user.budget,
    guardrail_summary: {
      diet_checked: user.diet,
      allergens_checked: user.allergens,
      all_items_safe: true,
      restaurant_open: true,
    },
    message,
  };
}

export async function placeOrder(
  user: UserProfile,
  confirmationId: string,
  confirmHighValue = false,
  groupCode?: string
): Promise<Order> {
  if (!confirmationId || !confirmationId.trim()) {
    await emitGuardrailBlock(user, "CONFIRMATION_REQUIRED", "place_order called without confirmation_id.");
    throw new DomainError(
      400,
      "CONFIRMATION_REQUIRED",
      "A valid confirmation_id from preview_order is required before placing an order."
    );
  }

  const trimmedId = confirmationId.trim();
  const redis = getRedis();

  const alreadyUsed = await redis.get(`${USED_KEY_PREFIX}${trimmedId}`);
  if (alreadyUsed) {
    await emitGuardrailBlock(user, "CONFIRMATION_USED", `Replay attempted for ${trimmedId}.`);
    throw new DomainError(
      409,
      "CONFIRMATION_USED",
      "This confirmation_id has already been used. Call preview_order to generate a fresh one."
    );
  }

  const rawToken = await redis.get(`${CONFIRM_KEY_PREFIX}${trimmedId}`);
  if (!rawToken) {
    await emitGuardrailBlock(user, "CONFIRMATION_INVALID", `Missing or expired confirmation_id: ${trimmedId}.`);
    throw new DomainError(
      400,
      "CONFIRMATION_INVALID",
      "Invalid or expired confirmation_id. Call preview_order first to obtain a fresh confirmation_id."
    );
  }

  const token = JSON.parse(rawToken) as StoredConfirmation;

  if (token.user_id !== user.id) {
    await emitGuardrailBlock(user, "CONFIRMATION_INVALID", "Cross-user confirmation_id rejected.");
    throw new DomainError(
      403,
      "CONFIRMATION_INVALID",
      "This confirmation_id does not belong to your account."
    );
  }

  if (Date.now() > new Date(token.expires_at).getTime()) {
    await redis.del(`${CONFIRM_KEY_PREFIX}${trimmedId}`);
    await emitGuardrailBlock(user, "CONFIRMATION_EXPIRED", `Expired confirmation_id: ${trimmedId}.`);
    throw new DomainError(
      410,
      "CONFIRMATION_EXPIRED",
      "This confirmation_id has expired. Call preview_order again."
    );
  }

  const cart = await viewCart(user);
  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new DomainError(400, "EMPTY_CART", "Your cart is empty.");
  }

  const currentHash = computeCartHash(cart);
  if (currentHash !== token.cart_hash) {
    await emitGuardrailBlock(user, "CART_CHANGED", "Cart modified after preview_order.");
    throw new DomainError(
      409,
      "CART_CHANGED",
      "Your cart changed after preview_order was called. Call preview_order again to get a fresh confirmation_id."
    );
  }

  // HIGH-VALUE GUARDRAIL (> ₹2,000): do NOT consume token yet so user can explicitly re-confirm
  if (token.requires_high_value_confirmation && !confirmHighValue) {
    await emitGuardrailBlock(
      user,
      "HIGH_VALUE_RECONFIRM_REQUIRED",
      `Order total ₹${cart.total} exceeds ₹${config.highValueThresholdInr}.`,
      { total: cart.total, threshold: config.highValueThresholdInr }
    );
    throw new DomainError(
      422,
      "HIGH_VALUE_RECONFIRM_REQUIRED",
      `This order is ₹${cart.total}, which is above ₹${config.highValueThresholdInr}. Please confirm explicitly with the user and re-call place_order with confirm_high_value: true.`,
      {
        details: {
          total: cart.total,
          threshold: config.highValueThresholdInr,
          confirmation_id: trimmedId,
        },
      }
    );
  }

  // Re-validate restaurant and all dishes before atomic consume
  const db = getDb();
  const restaurant = await db.getRestaurantById(cart.restaurant_id);
  if (!restaurant || !restaurant.is_open) {
    await emitGuardrailBlock(user, "RESTAURANT_CLOSED", "Restaurant closed before order placement.");
    throw new DomainError(409, "RESTAURANT_CLOSED", "Restaurant is currently closed.");
  }

  for (const item of cart.items) {
    const dish = await db.getDishById(item.dish_id);
    if (!dish) throw new DomainError(404, "NOT_FOUND", `Dish ${item.dish_id} not found.`);
    const check = evaluateDishGuardrails(user, restaurant, dish);
    if (!check.allowed) {
      const code = check.code ?? "DIET_VIOLATION";
      await emitGuardrailBlock(user, code, check.reasons.join(" "), { dish_id: dish.id });
      throw new DomainError(422, code, check.reasons.join(" "));
    }
  }

  // ATOMIC single-use consumption via Redis GETDEL — prevents double-order race conditions
  const consumed = await redis.getDel(`${CONFIRM_KEY_PREFIX}${trimmedId}`);
  if (!consumed) {
    throw new DomainError(
      409,
      "CONFIRMATION_USED",
      "This confirmation_id was already consumed by another request."
    );
  }
  await redis.set(`${USED_KEY_PREFIX}${trimmedId}`, "1", 3600);
  metrics.confirmationTokensConsumed += 1;

  const now = new Date().toISOString();
  const orderId = `ORD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

  // Delivery address is ALWAYS pulled from the authenticated user's profile — never from LLM/catalog text!
  const order: Order = {
    id: orderId,
    user_id: user.id,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    delivery_address: user.address,
    items: cart.items,
    subtotal: cart.subtotal,
    delivery_fee: cart.delivery_fee,
    taxes: cart.taxes,
    total: cart.total,
    eta_minutes: cart.eta_minutes ?? 30,
    status: "PLACED",
    history: [
      {
        status: "PLACED",
        timestamp: now,
        note: `Order placed at ${restaurant.name}. Sent to kitchen.`,
      },
    ],
    confirmation_id: trimmedId,
    group_code: groupCode,
    created_at: now,
    updated_at: now,
  };

  await db.createOrder(order);
  await db.saveCart(emptyCart(user.id));
  metrics.ordersPlacedTotal += 1;

  await getEventBus().publish(TOPICS.ORDERS, "order.placed", order.id, {
    order_id: order.id,
    user_id: user.id,
    restaurant_id: restaurant.id,
    total: order.total,
    status: order.status,
  });

  await redis.publish(`orders:user:${user.id}`, JSON.stringify(order));
  await redis.publish(`orders:${order.id}`, JSON.stringify(order));
  await db.recordAudit("order.placed", user.id, { order_id: order.id, total: order.total });

  logger.info("Order placed", {
    order_id: order.id,
    user_id: user.id,
    restaurant_id: restaurant.id,
    total: order.total,
  });

  return order;
}

export async function trackOrder(user: UserProfile, orderId: string): Promise<Order> {
  const order = await getDb().getOrderById(orderId.trim());
  if (!order || order.user_id !== user.id) {
    throw new DomainError(404, "NOT_FOUND", `Order ${orderId} not found for your account.`);
  }
  return order;
}

export async function listOrders(user: UserProfile): Promise<Order[]> {
  return getDb().getOrdersByUser(user.id);
}

export async function cancelOrder(
  user: UserProfile,
  orderId: string,
  reason = "Cancelled by user"
): Promise<Order> {
  const db = getDb();
  const order = await db.getOrderById(orderId.trim());
  if (!order || order.user_id !== user.id) {
    throw new DomainError(404, "NOT_FOUND", `Order ${orderId} not found for your account.`);
  }

  const cancellable = new Set(["PLACED", "ACCEPTED", "PREPARING"]);
  if (!cancellable.has(order.status)) {
    throw new DomainError(
      409,
      "CANNOT_CANCEL",
      `Order ${order.id} cannot be cancelled because it is already ${order.status}.`
    );
  }

  const now = new Date().toISOString();
  const updated: Order = {
    ...order,
    status: "CANCELLED",
    history: [
      ...order.history,
      { status: "CANCELLED", timestamp: now, note: reason },
    ],
    updated_at: now,
  };

  await db.updateOrder(updated);
  metrics.ordersCancelledTotal += 1;

  await getEventBus().publish(TOPICS.ORDERS, "order.cancelled", updated.id, {
    order_id: updated.id,
    user_id: user.id,
    reason,
    status: updated.status,
  });

  const redis = getRedis();
  await redis.publish(`orders:user:${user.id}`, JSON.stringify(updated));
  await redis.publish(`orders:${updated.id}`, JSON.stringify(updated));
  return updated;
}
