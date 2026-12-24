import { Kafka, type Producer, type Consumer } from "kafkajs";
import { EventEmitter } from "node:events";
import { config } from "../config.js";
import { logger, metrics } from "./logger.js";

export const TOPICS = {
  ORDERS: "twiggy.orders",
  CARTS: "twiggy.carts",
  GUARDRAILS: "twiggy.guardrails",
  SECURITY: "twiggy.security",
} as const;

export type TopicName = (typeof TOPICS)[keyof typeof TOPICS];

export interface DomainEvent<T = Record<string, unknown>> {
  id: string;
  topic: TopicName;
  type: string;
  key: string;
  timestamp: string;
  payload: T;
}

export type EventHandler = (event: DomainEvent) => Promise<void> | void;

export interface EventBusAdapter {
  mode: "kafka" | "memory";
  publish<T extends Record<string, unknown>>(
    topic: TopicName,
    type: string,
    key: string,
    payload: T
  ): Promise<DomainEvent<T>>;
  subscribe(topic: TopicName, groupId: string, handler: EventHandler): Promise<void>;
  getRecentEvents(limit?: number): DomainEvent[];
  close(): Promise<void>;
}

class MemoryEventBus implements EventBusAdapter {
  public readonly mode = "memory" as const;
  private emitter = new EventEmitter();
  private recent: DomainEvent[] = [];

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  async publish<T extends Record<string, unknown>>(
    topic: TopicName,
    type: string,
    key: string,
    payload: T
  ): Promise<DomainEvent<T>> {
    const event: DomainEvent<T> = {
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      topic,
      type,
      key,
      timestamp: new Date().toISOString(),
      payload,
    };
    metrics.kafkaEventsPublished += 1;
    this.recent.unshift(event);
    if (this.recent.length > 200) this.recent.pop();

    // Dispatch asynchronously to mirror real Kafka consumer decoupling.
    setImmediate(() => {
      this.emitter.emit(topic, event);
    });
    return event;
  }

  async subscribe(topic: TopicName, _groupId: string, handler: EventHandler): Promise<void> {
    this.emitter.on(topic, (event: DomainEvent) => {
      metrics.kafkaEventsConsumed += 1;
      void Promise.resolve(handler(event)).catch((err) => {
        logger.error("Event handler error", {
          topic,
          event_type: event.type,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    });
  }

  getRecentEvents(limit = 50): DomainEvent[] {
    return this.recent.slice(0, limit);
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}

class KafkaEventBus implements EventBusAdapter {
  public readonly mode = "kafka" as const;
  private kafka: Kafka;
  private producer: Producer;
  private consumers: Consumer[] = [];
  private recent: DomainEvent[] = [];

  constructor(brokers: string[]) {
    this.kafka = new Kafka({
      clientId: config.kafkaClientId,
      brokers,
      retry: { retries: 2 },
    });
    this.producer = this.kafka.producer();
  }

  async connect(): Promise<void> {
    await this.producer.connect();
  }

  async publish<T extends Record<string, unknown>>(
    topic: TopicName,
    type: string,
    key: string,
    payload: T
  ): Promise<DomainEvent<T>> {
    const event: DomainEvent<T> = {
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      topic,
      type,
      key,
      timestamp: new Date().toISOString(),
      payload,
    };
    await this.producer.send({
      topic,
      messages: [{ key, value: JSON.stringify(event) }],
    });
    metrics.kafkaEventsPublished += 1;
    this.recent.unshift(event);
    if (this.recent.length > 200) this.recent.pop();
    return event;
  }

  async subscribe(topic: TopicName, groupId: string, handler: EventHandler): Promise<void> {
    const consumer = this.kafka.consumer({ groupId });
    await consumer.connect();
    await consumer.subscribe({ topic, fromBeginning: false });
    await consumer.run({
      eachMessage: async ({ message }) => {
        if (!message.value) return;
        metrics.kafkaEventsConsumed += 1;
        const parsed = JSON.parse(message.value.toString()) as DomainEvent;
        await handler(parsed);
      },
    });
    this.consumers.push(consumer);
  }

  getRecentEvents(limit = 50): DomainEvent[] {
    return this.recent.slice(0, limit);
  }

  async close(): Promise<void> {
    await this.producer.disconnect();
    for (const c of this.consumers) await c.disconnect();
  }
}

let bus: EventBusAdapter | null = null;

export async function initEventBus(): Promise<EventBusAdapter> {
  if (bus) return bus;

  if (config.kafkaBrokers.length > 0) {
    try {
      const kafkaBus = new KafkaEventBus(config.kafkaBrokers);
      await kafkaBus.connect();
      bus = kafkaBus;
      logger.info("Connected to Kafka", { brokers: config.kafkaBrokers, mode: "kafka" });
      return bus;
    } catch (err) {
      logger.warn("Kafka unavailable, falling back to in-process event bus", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  bus = new MemoryEventBus();
  logger.info("Using in-process Kafka-compatible event bus", { mode: "memory" });
  return bus;
}

export function getEventBus(): EventBusAdapter {
  if (!bus) {
    bus = new MemoryEventBus();
  }
  return bus;
}
