import { Redis } from "ioredis";
import { EventEmitter } from "node:events";
import { config } from "../config.js";
import { logger, metrics } from "./logger.js";

export interface RedisAdapter {
  mode: "redis" | "memory";
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
  /** Atomic get-and-delete (prevents race conditions on single-use confirmation IDs). */
  getDel(key: string): Promise<string | null>;
  incrWindow(key: string, windowSeconds: number): Promise<number>;
  publish(channel: string, message: string): Promise<void>;
  subscribe(channel: string, handler: (message: string) => void): () => void;
  close(): Promise<void>;
}

interface MemEntry {
  value: string;
  expiresAt: number | null;
}

class MemoryRedisAdapter implements RedisAdapter {
  public readonly mode = "memory" as const;
  private store = new Map<string, MemEntry>();
  private counters = new Map<string, { count: number; expiresAt: number }>();
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(500);
  }

  private isExpired(entry: MemEntry): boolean {
    return entry.expiresAt !== null && Date.now() > entry.expiresAt;
  }

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (this.isExpired(entry)) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    this.store.set(key, {
      value,
      expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null,
    });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async getDel(key: string): Promise<string | null> {
    const value = await this.get(key);
    this.store.delete(key);
    return value;
  }

  async incrWindow(key: string, windowSeconds: number): Promise<number> {
    const now = Date.now();
    const current = this.counters.get(key);
    if (!current || now > current.expiresAt) {
      this.counters.set(key, { count: 1, expiresAt: now + windowSeconds * 1000 });
      return 1;
    }
    current.count += 1;
    return current.count;
  }

  async publish(channel: string, message: string): Promise<void> {
    this.emitter.emit(channel, message);
  }

  subscribe(channel: string, handler: (message: string) => void): () => void {
    this.emitter.on(channel, handler);
    return () => {
      this.emitter.off(channel, handler);
    };
  }

  async close(): Promise<void> {
    this.store.clear();
    this.counters.clear();
    this.emitter.removeAllListeners();
  }
}

class IoRedisAdapter implements RedisAdapter {
  public readonly mode = "redis" as const;
  private client: Redis;
  private sub: Redis;
  private handlers = new Map<string, Set<(msg: string) => void>>();

  constructor(url: string) {
    this.client = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: true });
    this.sub = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: true });
  }

  async connect(): Promise<void> {
    await Promise.all([this.client.connect(), this.sub.connect()]);
    this.sub.on("message", (channel, message) => {
      const fns = this.handlers.get(channel);
      if (fns) for (const fn of fns) fn(message);
    });
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (ttlSeconds) await this.client.set(key, value, "EX", ttlSeconds);
    else await this.client.set(key, value);
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  async getDel(key: string): Promise<string | null> {
    // Redis 6.2+ atomic GETDEL
    const result = await this.client.call("GETDEL", key);
    return typeof result === "string" ? result : null;
  }

  async incrWindow(key: string, windowSeconds: number): Promise<number> {
    const count = await this.client.incr(key);
    if (count === 1) await this.client.expire(key, windowSeconds);
    return count;
  }

  async publish(channel: string, message: string): Promise<void> {
    await this.client.publish(channel, message);
  }

  subscribe(channel: string, handler: (message: string) => void): () => void {
    let fns = this.handlers.get(channel);
    if (!fns) {
      fns = new Set();
      this.handlers.set(channel, fns);
      void this.sub.subscribe(channel);
    }
    fns.add(handler);
    return () => {
      const set = this.handlers.get(channel);
      if (!set) return;
      set.delete(handler);
      if (set.size === 0) {
        this.handlers.delete(channel);
        void this.sub.unsubscribe(channel);
      }
    };
  }

  async close(): Promise<void> {
    await Promise.all([this.client.quit(), this.sub.quit()]);
  }
}

let instance: RedisAdapter | null = null;

export async function initRedis(): Promise<RedisAdapter> {
  if (instance) return instance;

  if (config.redisUrl) {
    try {
      const adapter = new IoRedisAdapter(config.redisUrl);
      await adapter.connect();
      instance = adapter;
      logger.info("Connected to Redis", { mode: "redis" });
      return instance;
    } catch (err) {
      logger.warn("Redis unavailable, falling back to in-memory Redis adapter", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  instance = new MemoryRedisAdapter();
  logger.info("Using in-memory Redis-compatible adapter", { mode: "memory" });
  return instance;
}

export function getRedis(): RedisAdapter {
  if (!instance) {
    instance = new MemoryRedisAdapter();
  }
  return instance;
}

export async function cachedJson<T>(
  key: string,
  ttlSeconds: number,
  loader: () => Promise<T>
): Promise<T> {
  const redis = getRedis();
  const hit = await redis.get(key);
  if (hit) {
    metrics.cacheHits += 1;
    return JSON.parse(hit) as T;
  }
  metrics.cacheMisses += 1;
  const fresh = await loader();
  await redis.set(key, JSON.stringify(fresh), ttlSeconds);
  return fresh;
}
