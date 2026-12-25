import type { NextFunction, Request, Response } from "express";
import { createTooManyRequestsError } from "../utils/errors";
import { formatSafeError } from "../utils/redact";

export const CHAT_RATE_LIMIT_MAX_MESSAGES = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;

export const CHAT_RATE_LIMIT_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {current, ttl}
`;

export interface RedisRateLimitClient {
  eval(
    script: string,
    options: { keys: string[]; arguments: string[] }
  ): Promise<unknown>;
}

export interface ChatRateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  resetUnixSeconds: number;
}

export interface ChatRateLimiterStore {
  consume(userId: string): Promise<ChatRateLimitResult>;
}

/**
 * Atomic single-instance in-memory fixed-window limiter (synchronous Map update).
 * Not safe across multiple backend instances; swap in RedisChatRateLimiterStore when REDIS_URL is set.
 */
export class InMemoryChatRateLimiterStore implements ChatRateLimiterStore {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  constructor(
    limit = CHAT_RATE_LIMIT_MAX_MESSAGES,
    windowMs = CHAT_RATE_LIMIT_WINDOW_MS
  ) {
    this.limit = limit;
    this.windowMs = windowMs;

    const cleanup = setInterval(() => {
      const now = Date.now();
      for (const [key, bucket] of this.buckets) {
        if (bucket.resetAt <= now) {
          this.buckets.delete(key);
        }
      }
    }, Math.max(windowMs, 30_000));
    cleanup.unref?.();
  }

  async consume(userId: string): Promise<ChatRateLimitResult> {
    const now = Date.now();
    let bucket = this.buckets.get(userId);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + this.windowMs };
      this.buckets.set(userId, bucket);
    }

    bucket.count += 1;
    const ttlMs = Math.max(0, bucket.resetAt - now);
    const remaining = Math.max(0, this.limit - bucket.count);

    return {
      allowed: bucket.count <= this.limit,
      limit: this.limit,
      remaining,
      retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)),
      resetUnixSeconds: Math.ceil(bucket.resetAt / 1000),
    };
  }
}

/**
 * Atomic Redis Lua fixed-window limiter for horizontally scaled deployments.
 */
export class RedisChatRateLimiterStore implements ChatRateLimiterStore {
  private readonly client: RedisRateLimitClient;
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(
    client: RedisRateLimitClient,
    limit = CHAT_RATE_LIMIT_MAX_MESSAGES,
    windowMs = CHAT_RATE_LIMIT_WINDOW_MS
  ) {
    this.client = client;
    this.limit = limit;
    this.windowMs = windowMs;
  }

  async consume(userId: string): Promise<ChatRateLimitResult> {
    const key = `krikbuzz:chat-rl:${userId}`;
    const raw = (await this.client.eval(CHAT_RATE_LIMIT_LUA, {
      keys: [key],
      arguments: [String(this.windowMs)],
    })) as [number | string, number | string];

    const count = Number(raw[0]);
    const ttlMs = Math.max(0, Number(raw[1]));
    const remaining = Math.max(0, this.limit - count);

    return {
      allowed: count <= this.limit,
      limit: this.limit,
      remaining,
      retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)),
      resetUnixSeconds: Math.ceil((Date.now() + ttlMs) / 1000),
    };
  }
}

export function createChatRateLimitMiddleware(
  getStore: () => ChatRateLimiterStore
) {
  return async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const userId = req.user?.id;
    if (!userId) {
      next(createTooManyRequestsError("Authentication required for chat rate limit."));
      return;
    }

    try {
      const result = await getStore().consume(userId);
      res.setHeader("X-RateLimit-Limit", String(result.limit));
      res.setHeader("X-RateLimit-Remaining", String(result.remaining));
      res.setHeader("X-RateLimit-Reset", String(result.resetUnixSeconds));

      if (!result.allowed) {
        res.setHeader("Retry-After", String(result.retryAfterSeconds));
        next(
          createTooManyRequestsError(
            `Rate limit exceeded: max ${result.limit} messages per 10 seconds. Try again in ${result.retryAfterSeconds}s.`
          )
        );
        return;
      }

      next();
    } catch (error) {
      console.error("[CHAT RATE LIMIT] Store error:", formatSafeError(error));
      // Fail safely without bypassing the rate limit.
      next(
        createTooManyRequestsError(
          "Chat rate limiter temporarily unavailable. Please retry shortly."
        )
      );
    }
  };
}

let activeChatRateLimiterStore: ChatRateLimiterStore =
  new InMemoryChatRateLimiterStore();

export function setChatRateLimiterStore(store: ChatRateLimiterStore): void {
  activeChatRateLimiterStore = store;
}

export const chatRateLimiter = createChatRateLimitMiddleware(
  () => activeChatRateLimiterStore
);
