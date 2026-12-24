import { initDatabase } from "./index.js";
import { logger } from "../infra/logger.js";

async function run() {
  const db = await initDatabase();
  const restaurants = await db.getRestaurants();
  const dishes = await db.getAllDishes();
  logger.info("Seed complete", {
    mode: db.mode,
    restaurants: restaurants.length,
    dishes: dishes.length,
  });
  await db.close();
}

run().catch((err) => {
  logger.error("Seed failed", { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
