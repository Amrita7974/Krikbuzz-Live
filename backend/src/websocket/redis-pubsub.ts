import crypto from "node:crypto";
import { createClient } from "redis";
import type { RedisLeaseClient } from "../simulator/distributed-lease";
import { formatSafeError } from "../utils/redact";
import { MATCH_ID_PATTERN, type WsServerEvent } from "./protocol";
import type { MatchEventBus, MatchEventHandler } from "./pubsub";

export const REDIS_MATCH_CHANNEL_PREFIX = "krikbuzz:match:";

export interface RedisBusEnvelope {
  version: 1;
  originInstanceId: string;
  matchId: string;
  publishedAt: string;
  event: WsServerEvent;
}

export interface RedisPubSubClient {
  isOpen: boolean;
  isReady: boolean;
  connect(): Promise<unknown>;
  quit(): Promise<unknown>;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  publish(channel: string, message: string): Promise<number>;
  subscribe(channel: string, listener: (message: string, channel: string) => void): Promise<void>;
  unsubscribe(channel: string): Promise<void>;
}

export interface RedisMatchEventBusOptions {
  publisher: RedisPubSubClient;
  subscriber: RedisPubSubClient;
  instanceId?: string;
  onError?: (scope: "publisher" | "subscriber" | "protocol", message: string) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isValidWsServerEvent(value: unknown): value is WsServerEvent {
  if (!isRecord(value) || typeof value.type !== "string") return false;

  switch (value.type) {
    case "connection:ack":
      return (
        typeof value.matchId === "string" &&
        typeof value.since === "number" &&
        Number.isSafeInteger(value.since) &&
        value.since >= 0 &&
        typeof value.connectedAt === "string"
      );
    case "ball":
      return (
        typeof value.matchId === "string" &&
        typeof value.seq === "number" &&
        Number.isSafeInteger(value.seq) &&
        value.seq >= 0 &&
        typeof value.inningsNumber === "number" &&
        typeof value.overNumber === "number" &&
        typeof value.ballNumber === "number" &&
        typeof value.batter === "string" &&
        typeof value.bowler === "string" &&
        typeof value.runs === "number" &&
        typeof value.extraRuns === "number" &&
        typeof value.wickets === "number" &&
        typeof value.deliveryType === "string" &&
        typeof value.isLegal === "boolean" &&
        typeof value.timestamp === "string"
      );
    case "leaderboard":
      return typeof value.matchId === "string" && Array.isArray(value.entries);
    case "chat":
      return typeof value.matchId === "string" && isRecord(value.message);
    case "commentary":
      return typeof value.matchId === "string" && isRecord(value.commentary);
    case "summary":
      return typeof value.matchId === "string" && isRecord(value.summary);
    case "error":
      return typeof value.code === "string" && typeof value.message === "string";
    default:
      return false;
  }
}

export function getMatchRedisChannel(matchId: string): string {
  return `${REDIS_MATCH_CHANNEL_PREFIX}${matchId}`;
}

export function parseRedisBusEnvelope(
  raw: string,
  expectedChannel?: string
): RedisBusEnvelope | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) return null;
  if (parsed.version !== 1) return null;
  if (
    typeof parsed.originInstanceId !== "string" ||
    parsed.originInstanceId.trim().length === 0
  ) {
    return null;
  }
  if (typeof parsed.matchId !== "string" || !MATCH_ID_PATTERN.test(parsed.matchId)) {
    return null;
  }
  if (typeof parsed.publishedAt !== "string") return null;
  if (!isValidWsServerEvent(parsed.event)) return null;

  if (parsed.event.type !== "error" && parsed.event.matchId !== parsed.matchId) {
    return null;
  }

  if (expectedChannel && expectedChannel !== getMatchRedisChannel(parsed.matchId)) {
    return null;
  }

  return parsed as unknown as RedisBusEnvelope;
}

/**
 * Redis-backed cross-instance MatchEventBus using separate publisher and
 * subscriber connections.
 *
 * Self-echo suppression:
 * - publish() dispatches locally first, then publishes a versioned envelope
 *   stamped with `originInstanceId`.
 * - Subscriber drops any envelope whose `originInstanceId` matches this instance
 *   so local WebSocket clients never receive duplicate deliveries.
 */
export class RedisMatchEventBus implements MatchEventBus {
  private readonly publisher: RedisPubSubClient;
  private readonly subscriber: RedisPubSubClient;
  private readonly instanceId: string;
  private readonly onError: (
    scope: "publisher" | "subscriber" | "protocol",
    message: string
  ) => void;

  private readonly channels = new Map<string, Set<MatchEventHandler>>();
  private readonly subscribedRedisChannels = new Set<string>();
  private readonly pendingSubscribes = new Set<string>();
  private closed = false;

  constructor(options: RedisMatchEventBusOptions) {
    this.publisher = options.publisher;
    this.subscriber = options.subscriber;
    this.instanceId = options.instanceId ?? crypto.randomUUID();
    this.onError =
      options.onError ??
      ((scope, message) => {
        console.error(`[REDIS PUBSUB:${scope}]`, message);
      });

    this.publisher.on("error", (err) => {
      this.onError("publisher", formatSafeError(err));
    });
    this.subscriber.on("error", (err) => {
      this.onError("subscriber", formatSafeError(err));
    });
  }

  getInstanceId(): string {
    return this.instanceId;
  }

  async connect(): Promise<void> {
    if (!this.publisher.isOpen) {
      await this.publisher.connect();
    }
    if (!this.subscriber.isOpen) {
      await this.subscriber.connect();
    }
  }

  async publish(matchId: string, event: WsServerEvent): Promise<void> {
    if (!MATCH_ID_PATTERN.test(matchId)) {
      throw new Error("Invalid matchId for Redis publish");
    }

    // Deliver immediately to local WebSocket subscribers on this instance.
    this.dispatchLocal(matchId, event);

    const envelope: RedisBusEnvelope = {
      version: 1,
      originInstanceId: this.instanceId,
      matchId,
      publishedAt: new Date().toISOString(),
      event,
    };

    try {
      await this.publisher.publish(
        getMatchRedisChannel(matchId),
        JSON.stringify(envelope)
      );
    } catch (error) {
      this.onError("publisher", `Publish failed: ${formatSafeError(error)}`);
      throw error;
    }
  }

  subscribe(matchId: string, handler: MatchEventHandler): () => void {
    let handlers = this.channels.get(matchId);
    const isFirstLocalSubscriber = !handlers;
    if (!handlers) {
      handlers = new Set();
      this.channels.set(matchId, handlers);
    }
    handlers.add(handler);

    if (isFirstLocalSubscriber && !this.closed) {
      void this.ensureRedisSubscription(matchId);
    }

    return () => {
      const current = this.channels.get(matchId);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.channels.delete(matchId);
        void this.releaseRedisSubscription(matchId);
      }
    };
  }

  async close(): Promise<void> {
    this.closed = true;
    const activeChannels = [...this.subscribedRedisChannels];
    this.subscribedRedisChannels.clear();
    this.pendingSubscribes.clear();
    this.channels.clear();

    for (const channel of activeChannels) {
      try {
        if (this.subscriber.isReady) {
          await this.subscriber.unsubscribe(channel);
        }
      } catch {
        // Ignore unsubscribe failures during shutdown.
      }
    }

    await Promise.allSettled([
      this.subscriber.isOpen ? this.subscriber.quit() : Promise.resolve(),
      this.publisher.isOpen ? this.publisher.quit() : Promise.resolve(),
    ]);
  }

  private dispatchLocal(matchId: string, event: WsServerEvent): void {
    const handlers = this.channels.get(matchId);
    if (!handlers || handlers.size === 0) return;

    for (const handler of [...handlers]) {
      try {
        handler(event);
      } catch (error) {
        this.onError("protocol", `Local handler error: ${formatSafeError(error)}`);
      }
    }
  }

  private async ensureRedisSubscription(matchId: string): Promise<void> {
    const channel = getMatchRedisChannel(matchId);
    if (
      this.closed ||
      this.subscribedRedisChannels.has(channel) ||
      this.pendingSubscribes.has(channel)
    ) {
      return;
    }

    this.pendingSubscribes.add(channel);
    try {
      await this.subscriber.subscribe(channel, (message, receivedChannel) => {
        this.handleIncomingRedisMessage(message, receivedChannel);
      });
      this.subscribedRedisChannels.add(channel);
    } catch (error) {
      this.onError(
        "subscriber",
        `Subscribe failed for ${channel}: ${formatSafeError(error)}`
      );
    } finally {
      this.pendingSubscribes.delete(channel);
    }
  }

  private async releaseRedisSubscription(matchId: string): Promise<void> {
    const channel = getMatchRedisChannel(matchId);
    if (!this.subscribedRedisChannels.has(channel)) return;

    this.subscribedRedisChannels.delete(channel);
    try {
      if (this.subscriber.isReady) {
        await this.subscriber.unsubscribe(channel);
      }
    } catch (error) {
      this.onError(
        "subscriber",
        `Unsubscribe failed for ${channel}: ${formatSafeError(error)}`
      );
    }
  }

  private handleIncomingRedisMessage(raw: string, receivedChannel: string): void {
    const envelope = parseRedisBusEnvelope(raw, receivedChannel);
    if (!envelope) {
      this.onError("protocol", "Dropped invalid Redis match event envelope");
      return;
    }

    // Suppress echo so the publishing instance does not double-deliver locally.
    if (envelope.originInstanceId === this.instanceId) {
      return;
    }

    this.dispatchLocal(envelope.matchId, envelope.event);
  }
}

export async function createRedisMatchEventBus(
  redisUrl: string,
  instanceId?: string
): Promise<{
  eventBus: RedisMatchEventBus;
  leaseClient: RedisLeaseClient;
}> {
  const socketOptions = {
    reconnectStrategy(retries: number) {
      return Math.min(250 * Math.pow(2, Math.min(retries, 6)), 10_000);
    },
  };

  const publisher = createClient({ url: redisUrl, socket: socketOptions });
  const subscriber = publisher.duplicate();

  const eventBus = new RedisMatchEventBus({
    publisher: publisher as unknown as RedisPubSubClient,
    subscriber: subscriber as unknown as RedisPubSubClient,
    instanceId,
  });

  await eventBus.connect();
  return {
    eventBus,
    leaseClient: publisher as unknown as RedisLeaseClient,
  };
}
