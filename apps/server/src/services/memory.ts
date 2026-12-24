import type { Order, UserProfile } from "@twiggy/shared";
import { getDb } from "../db/index.js";

export interface PreferenceMemory {
  has_history: boolean;
  total_orders: number;
  favorite_restaurant?: { id: string; name: string; count: number };
  usual_dish?: { dish_id: string; dish_name: string; restaurant_id: string; restaurant_name: string; count: number };
  prompt_hint: string | null;
}

export async function getUserPreferenceMemory(user: UserProfile): Promise<PreferenceMemory> {
  const orders: Order[] = (await getDb().getOrdersByUser(user.id)).filter(
    (o) => o.status !== "CANCELLED"
  );

  if (orders.length === 0) {
    return {
      has_history: false,
      total_orders: 0,
      prompt_hint: null,
    };
  }

  const restCounts = new Map<string, { name: string; count: number }>();
  const dishCounts = new Map<
    string,
    { dish_name: string; restaurant_id: string; restaurant_name: string; count: number }
  >();

  for (const order of orders) {
    const r = restCounts.get(order.restaurant_id) ?? { name: order.restaurant_name, count: 0 };
    r.count += 1;
    restCounts.set(order.restaurant_id, r);

    for (const item of order.items) {
      const d = dishCounts.get(item.dish_id) ?? {
        dish_name: item.dish_name,
        restaurant_id: item.restaurant_id,
        restaurant_name: item.restaurant_name,
        count: 0,
      };
      d.count += item.quantity;
      dishCounts.set(item.dish_id, d);
    }
  }

  const favRestEntry = [...restCounts.entries()].sort((a, b) => b[1].count - a[1].count)[0];
  const favDishEntry = [...dishCounts.entries()].sort((a, b) => b[1].count - a[1].count)[0];

  const favorite_restaurant = favRestEntry
    ? { id: favRestEntry[0], name: favRestEntry[1].name, count: favRestEntry[1].count }
    : undefined;
  const usual_dish = favDishEntry
    ? { dish_id: favDishEntry[0], ...favDishEntry[1] }
    : undefined;

  return {
    has_history: true,
    total_orders: orders.length,
    favorite_restaurant,
    usual_dish,
    prompt_hint: usual_dish
      ? `Your usual: ${usual_dish.dish_name} from ${usual_dish.restaurant_name}?`
      : favorite_restaurant
        ? `Order again from ${favorite_restaurant.name}?`
        : null,
  };
}
