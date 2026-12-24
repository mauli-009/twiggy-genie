import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import type {
  Cart,
  Dish,
  GroupOrderRoom,
  Order,
  Restaurant,
  UserProfile,
} from "@twiggy/shared";
import { config } from "../config.js";
import { logger } from "../infra/logger.js";

const { Pool } = pg;

export interface StoredUser extends UserProfile {
  password_hash: string;
}

export interface AuditEvent {
  event_type: string;
  user_id?: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface Database {
  mode: "postgres" | "local";
  seedCatalog(restaurants: Restaurant[], dishes: Dish[]): Promise<void>;
  getRestaurants(): Promise<Restaurant[]>;
  getRestaurantById(id: string): Promise<Restaurant | null>;
  getDishesByRestaurant(restaurantId: string): Promise<Dish[]>;
  getAllDishes(): Promise<Dish[]>;
  getDishById(id: string): Promise<Dish | null>;

  createUser(user: StoredUser): Promise<StoredUser>;
  getUserById(id: string): Promise<StoredUser | null>;
  getUserByEmail(email: string): Promise<StoredUser | null>;
  updateUser(id: string, patch: Partial<StoredUser>): Promise<StoredUser | null>;

  getCart(userId: string): Promise<Cart>;
  saveCart(cart: Cart): Promise<Cart>;

  createOrder(order: Order): Promise<Order>;
  getOrderById(id: string): Promise<Order | null>;
  getOrdersByUser(userId: string): Promise<Order[]>;
  updateOrder(order: Order): Promise<Order>;

  saveGroupOrder(room: GroupOrderRoom): Promise<GroupOrderRoom>;
  getGroupOrder(code: string): Promise<GroupOrderRoom | null>;

  recordAudit(eventType: string, userId: string | null, payload: Record<string, unknown>): Promise<void>;
  close(): Promise<void>;
}

export function emptyCart(userId: string): Cart {
  return {
    user_id: userId,
    restaurant_id: null,
    restaurant_name: null,
    items: [],
    subtotal: 0,
    delivery_fee: 0,
    taxes: 0,
    total: 0,
    eta_minutes: null,
    updated_at: new Date().toISOString(),
  };
}

function resolveDatasetPath(): string {
  if (fs.existsSync(path.join(config.datasetDir, "restaurants.json"))) {
    return config.datasetDir;
  }
  return config.rootDatasetFallback;
}

export function loadDatasetFiles(): { restaurants: Restaurant[]; dishes: Dish[] } {
  const dir = resolveDatasetPath();
  const restaurants = JSON.parse(
    fs.readFileSync(path.join(dir, "restaurants.json"), "utf8")
  ) as Restaurant[];
  const dishes = JSON.parse(
    fs.readFileSync(path.join(dir, "dishes.json"), "utf8")
  ) as Dish[];
  return { restaurants, dishes };
}

class LocalDatabase implements Database {
  public readonly mode = "local" as const;
  private restaurants = new Map<string, Restaurant>();
  private dishes = new Map<string, Dish>();
  private dishesByRestaurant = new Map<string, Dish[]>();
  private users = new Map<string, StoredUser>();
  private usersByEmail = new Map<string, string>();
  private carts = new Map<string, Cart>();
  private orders = new Map<string, Order>();
  private groups = new Map<string, GroupOrderRoom>();
  private audits: AuditEvent[] = [];
  private persistPath = path.resolve(process.cwd(), "data/local-store.json");
  private persistTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.loadPersisted();
  }

  private loadPersisted() {
    try {
      if (!fs.existsSync(this.persistPath)) return;
      const raw = JSON.parse(fs.readFileSync(this.persistPath, "utf8")) as {
        users?: StoredUser[];
        carts?: Cart[];
        orders?: Order[];
        groups?: GroupOrderRoom[];
      };
      for (const u of raw.users ?? []) {
        this.users.set(u.id, u);
        this.usersByEmail.set(u.email.toLowerCase(), u.id);
      }
      for (const c of raw.carts ?? []) this.carts.set(c.user_id, c);
      for (const o of raw.orders ?? []) this.orders.set(o.id, o);
      for (const g of raw.groups ?? []) this.groups.set(g.code, g);
    } catch {
      // Fresh store if file is unreadable
    }
  }

  private schedulePersist() {
    if (this.persistTimer || process.env.NODE_ENV === "test") return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      try {
        fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
        // Keep persisted file compact by omitting ephemeral eval users
        const nonEvalUsers = [...this.users.values()].filter((u) => !u.is_eval);
        const nonEvalIds = new Set(nonEvalUsers.map((u) => u.id));
        const data = {
          users: nonEvalUsers,
          carts: [...this.carts.values()].filter((c) => nonEvalIds.has(c.user_id)),
          orders: [...this.orders.values()].filter((o) => nonEvalIds.has(o.user_id)),
          groups: [...this.groups.values()],
        };
        fs.writeFileSync(this.persistPath, JSON.stringify(data));
      } catch {
        // Ignore write errors in read-only sandboxes
      }
    }, 300);
    this.persistTimer.unref();
  }

  async seedCatalog(restaurants: Restaurant[], dishes: Dish[]): Promise<void> {
    this.restaurants.clear();
    this.dishes.clear();
    this.dishesByRestaurant.clear();
    for (const r of restaurants) this.restaurants.set(r.id, r);
    for (const d of dishes) {
      this.dishes.set(d.id, d);
      const list = this.dishesByRestaurant.get(d.restaurant_id) ?? [];
      list.push(d);
      this.dishesByRestaurant.set(d.restaurant_id, list);
    }
  }

  async getRestaurants(): Promise<Restaurant[]> {
    return [...this.restaurants.values()];
  }

  async getRestaurantById(id: string): Promise<Restaurant | null> {
    return this.restaurants.get(id) ?? null;
  }

  async getDishesByRestaurant(restaurantId: string): Promise<Dish[]> {
    return this.dishesByRestaurant.get(restaurantId) ?? [];
  }

  async getAllDishes(): Promise<Dish[]> {
    return [...this.dishes.values()];
  }

  async getDishById(id: string): Promise<Dish | null> {
    return this.dishes.get(id) ?? null;
  }

  async createUser(user: StoredUser): Promise<StoredUser> {
    this.users.set(user.id, user);
    this.usersByEmail.set(user.email.toLowerCase(), user.id);
    this.schedulePersist();
    return user;
  }

  async getUserById(id: string): Promise<StoredUser | null> {
    return this.users.get(id) ?? null;
  }

  async getUserByEmail(email: string): Promise<StoredUser | null> {
    const id = this.usersByEmail.get(email.toLowerCase());
    return id ? this.users.get(id) ?? null : null;
  }

  async updateUser(id: string, patch: Partial<StoredUser>): Promise<StoredUser | null> {
    const existing = this.users.get(id);
    if (!existing) return null;
    const updated: StoredUser = { ...existing, ...patch, id: existing.id };
    this.users.set(id, updated);
    this.schedulePersist();
    return updated;
  }

  async getCart(userId: string): Promise<Cart> {
    return this.carts.get(userId) ?? emptyCart(userId);
  }

  async saveCart(cart: Cart): Promise<Cart> {
    const saved = { ...cart, updated_at: new Date().toISOString() };
    this.carts.set(cart.user_id, saved);
    this.schedulePersist();
    return saved;
  }

  async createOrder(order: Order): Promise<Order> {
    this.orders.set(order.id, order);
    this.schedulePersist();
    return order;
  }

  async getOrderById(id: string): Promise<Order | null> {
    return this.orders.get(id) ?? null;
  }

  async getOrdersByUser(userId: string): Promise<Order[]> {
    return [...this.orders.values()]
      .filter((o) => o.user_id === userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async updateOrder(order: Order): Promise<Order> {
    const updated = { ...order, updated_at: new Date().toISOString() };
    this.orders.set(order.id, updated);
    this.schedulePersist();
    return updated;
  }

  async saveGroupOrder(room: GroupOrderRoom): Promise<GroupOrderRoom> {
    const saved = { ...room, updated_at: new Date().toISOString() };
    this.groups.set(room.code, saved);
    this.schedulePersist();
    return saved;
  }

  async getGroupOrder(code: string): Promise<GroupOrderRoom | null> {
    return this.groups.get(code.toUpperCase()) ?? null;
  }

  async recordAudit(
    eventType: string,
    userId: string | null,
    payload: Record<string, unknown>
  ): Promise<void> {
    this.audits.unshift({
      event_type: eventType,
      user_id: userId,
      payload,
      created_at: new Date().toISOString(),
    });
    if (this.audits.length > 500) this.audits.pop();
  }

  async close(): Promise<void> {
    if (this.persistTimer) clearTimeout(this.persistTimer);
  }
}

class PostgresDatabase implements Database {
  public readonly mode = "postgres" as const;
  private pool: pg.Pool;

  constructor(url: string) {
    this.pool = new Pool({ connectionString: url, max: 20 });
  }

  async initSchema(): Promise<void> {
    const schemaPath = path.resolve(
      path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1")),
      "schema.sql"
    );
    if (fs.existsSync(schemaPath)) {
      const sql = fs.readFileSync(schemaPath, "utf8");
      await this.pool.query(sql);
    }
  }

  async seedCatalog(restaurants: Restaurant[], dishes: Dish[]): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      for (const r of restaurants) {
        await client.query(
          `INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           ON CONFLICT (id) DO UPDATE SET
             name=EXCLUDED.name, city=EXCLUDED.city, cuisine=EXCLUDED.cuisine,
             description=EXCLUDED.description, lat=EXCLUDED.lat, lng=EXCLUDED.lng,
             rating=EXCLUDED.rating, open_hours=EXCLUDED.open_hours, is_open=EXCLUDED.is_open,
             price_band=EXCLUDED.price_band`,
          [r.id, r.name, r.city, r.cuisine, r.description, r.lat, r.lng, r.rating, r.open_hours, r.is_open, r.price_band]
        );
      }
      for (const d of dishes) {
        await client.query(
          `INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)
           ON CONFLICT (id) DO UPDATE SET
             restaurant_id=EXCLUDED.restaurant_id, name=EXCLUDED.name, veg_type=EXCLUDED.veg_type,
             jain_friendly=EXCLUDED.jain_friendly, spice_level=EXCLUDED.spice_level,
             allergens=EXCLUDED.allergens, price=EXCLUDED.price, prep_minutes=EXCLUDED.prep_minutes,
             rating=EXCLUDED.rating`,
          [d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level, JSON.stringify(d.allergens), d.price, d.prep_minutes, d.rating]
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async getRestaurants(): Promise<Restaurant[]> {
    const { rows } = await this.pool.query("SELECT * FROM restaurants ORDER BY id");
    return rows;
  }

  async getRestaurantById(id: string): Promise<Restaurant | null> {
    const { rows } = await this.pool.query("SELECT * FROM restaurants WHERE id = $1", [id]);
    return rows[0] ?? null;
  }

  async getDishesByRestaurant(restaurantId: string): Promise<Dish[]> {
    const { rows } = await this.pool.query(
      "SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY id",
      [restaurantId]
    );
    return rows;
  }

  async getAllDishes(): Promise<Dish[]> {
    const { rows } = await this.pool.query("SELECT * FROM dishes ORDER BY id");
    return rows;
  }

  async getDishById(id: string): Promise<Dish | null> {
    const { rows } = await this.pool.query("SELECT * FROM dishes WHERE id = $1", [id]);
    return rows[0] ?? null;
  }

  async createUser(user: StoredUser): Promise<StoredUser> {
    const { rows } = await this.pool.query(
      `INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, is_eval, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13) RETURNING *`,
      [
        user.id,
        user.email.toLowerCase(),
        user.password_hash,
        user.name,
        user.city,
        user.address,
        user.lat,
        user.lng,
        user.diet,
        JSON.stringify(user.allergens),
        user.budget,
        user.is_eval ?? false,
        user.created_at,
      ]
    );
    return rows[0];
  }

  async getUserById(id: string): Promise<StoredUser | null> {
    const { rows } = await this.pool.query("SELECT * FROM users WHERE id = $1", [id]);
    return rows[0] ?? null;
  }

  async getUserByEmail(email: string): Promise<StoredUser | null> {
    const { rows } = await this.pool.query("SELECT * FROM users WHERE email = $1", [
      email.toLowerCase(),
    ]);
    return rows[0] ?? null;
  }

  async updateUser(id: string, patch: Partial<StoredUser>): Promise<StoredUser | null> {
    const current = await this.getUserById(id);
    if (!current) return null;
    const merged = { ...current, ...patch, id };
    const { rows } = await this.pool.query(
      `UPDATE users SET name=$2, city=$3, address=$4, lat=$5, lng=$6, diet=$7, allergens=$8::jsonb, budget=$9
       WHERE id=$1 RETURNING *`,
      [
        id,
        merged.name,
        merged.city,
        merged.address,
        merged.lat,
        merged.lng,
        merged.diet,
        JSON.stringify(merged.allergens),
        merged.budget,
      ]
    );
    return rows[0];
  }

  async getCart(userId: string): Promise<Cart> {
    const { rows } = await this.pool.query("SELECT * FROM carts WHERE user_id = $1", [userId]);
    if (!rows[0]) return emptyCart(userId);
    const r = rows[0];
    return {
      ...r,
      updated_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    };
  }

  async saveCart(cart: Cart): Promise<Cart> {
    const now = new Date().toISOString();
    await this.pool.query(
      `INSERT INTO carts (user_id, restaurant_id, restaurant_name, items, subtotal, delivery_fee, taxes, total, eta_minutes, updated_at)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (user_id) DO UPDATE SET
         restaurant_id=EXCLUDED.restaurant_id, restaurant_name=EXCLUDED.restaurant_name,
         items=EXCLUDED.items, subtotal=EXCLUDED.subtotal, delivery_fee=EXCLUDED.delivery_fee,
         taxes=EXCLUDED.taxes, total=EXCLUDED.total, eta_minutes=EXCLUDED.eta_minutes,
         updated_at=EXCLUDED.updated_at`,
      [
        cart.user_id,
        cart.restaurant_id,
        cart.restaurant_name,
        JSON.stringify(cart.items),
        cart.subtotal,
        cart.delivery_fee,
        cart.taxes,
        cart.total,
        cart.eta_minutes,
        now,
      ]
    );
    return { ...cart, updated_at: now };
  }

  async createOrder(order: Order): Promise<Order> {
    await this.pool.query(
      `INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, delivery_address, items, subtotal, delivery_fee, taxes, total, eta_minutes, status, history, confirmation_id, group_code, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17)`,
      [
        order.id,
        order.user_id,
        order.restaurant_id,
        order.restaurant_name,
        order.delivery_address,
        JSON.stringify(order.items),
        order.subtotal,
        order.delivery_fee,
        order.taxes,
        order.total,
        order.eta_minutes,
        order.status,
        JSON.stringify(order.history),
        order.confirmation_id,
        order.group_code ?? null,
        order.created_at,
        order.updated_at,
      ]
    );
    return order;
  }

  async getOrderById(id: string): Promise<Order | null> {
    const { rows } = await this.pool.query("SELECT * FROM orders WHERE id = $1", [id]);
    if (!rows[0]) return null;
    const r = rows[0];
    return {
      ...r,
      created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      updated_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    };
  }

  async getOrdersByUser(userId: string): Promise<Order[]> {
    const { rows } = await this.pool.query(
      "SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC",
      [userId]
    );
    return rows.map((r) => ({
      ...r,
      created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      updated_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    }));
  }

  async updateOrder(order: Order): Promise<Order> {
    const now = new Date().toISOString();
    await this.pool.query(
      `UPDATE orders SET status=$2, history=$3::jsonb, updated_at=$4 WHERE id=$1`,
      [order.id, order.status, JSON.stringify(order.history), now]
    );
    return { ...order, updated_at: now };
  }

  async saveGroupOrder(room: GroupOrderRoom): Promise<GroupOrderRoom> {
    const now = new Date().toISOString();
    await this.pool.query(
      `INSERT INTO group_orders (code, host_user_id, host_name, restaurant_id, restaurant_name, city, diet_policy, allergen_policy, members, items, subtotal, delivery_fee, taxes, total, status, order_id, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11,$12,$13,$14,$15,$16,$17,$18)
       ON CONFLICT (code) DO UPDATE SET
         restaurant_id=EXCLUDED.restaurant_id, restaurant_name=EXCLUDED.restaurant_name,
         diet_policy=EXCLUDED.diet_policy, allergen_policy=EXCLUDED.allergen_policy,
         members=EXCLUDED.members, items=EXCLUDED.items, subtotal=EXCLUDED.subtotal,
         delivery_fee=EXCLUDED.delivery_fee, taxes=EXCLUDED.taxes, total=EXCLUDED.total,
         status=EXCLUDED.status, order_id=EXCLUDED.order_id, updated_at=EXCLUDED.updated_at`,
      [
        room.code,
        room.host_user_id,
        room.host_name,
        room.restaurant_id,
        room.restaurant_name,
        room.city,
        room.diet_policy,
        JSON.stringify(room.allergen_policy),
        JSON.stringify(room.members),
        JSON.stringify(room.items),
        room.subtotal,
        room.delivery_fee,
        room.taxes,
        room.total,
        room.status,
        room.order_id ?? null,
        room.created_at,
        now,
      ]
    );
    return { ...room, updated_at: now };
  }

  async getGroupOrder(code: string): Promise<GroupOrderRoom | null> {
    const { rows } = await this.pool.query("SELECT * FROM group_orders WHERE code = $1", [
      code.toUpperCase(),
    ]);
    return rows[0] ?? null;
  }

  async recordAudit(
    eventType: string,
    userId: string | null,
    payload: Record<string, unknown>
  ): Promise<void> {
    await this.pool.query(
      "INSERT INTO audit_events (event_type, user_id, payload) VALUES ($1, $2, $3::jsonb)",
      [eventType, userId, JSON.stringify(payload)]
    );
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

let dbInstance: Database | null = null;

export async function initDatabase(): Promise<Database> {
  if (dbInstance) return dbInstance;

  if (config.databaseUrl) {
    try {
      const pgDb = new PostgresDatabase(config.databaseUrl);
      await pgDb.initSchema();
      dbInstance = pgDb;
      logger.info("Connected to PostgreSQL", { mode: "postgres" });
    } catch (err) {
      logger.warn("PostgreSQL unavailable, falling back to local persistent store", {
        error: err instanceof Error ? err.message : String(err),
      });
      dbInstance = new LocalDatabase();
    }
  } else {
    dbInstance = new LocalDatabase();
    logger.info("Using local persistent store seeded from dataset", { mode: "local" });
  }

  const { restaurants, dishes } = loadDatasetFiles();
  await dbInstance.seedCatalog(restaurants, dishes);
  logger.info("Catalog seeded", { restaurants: restaurants.length, dishes: dishes.length });
  return dbInstance;
}

export function getDb(): Database {
  if (!dbInstance) {
    throw new Error("Database not initialized. Call initDatabase() first.");
  }
  return dbInstance;
}
